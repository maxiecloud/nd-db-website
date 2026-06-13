[CmdletBinding()]
param(
    [string]$SnapshotPath = (Join-Path (Split-Path -Parent $PSScriptRoot) 'exported-snapshot-data\nengtiao-db-snapshot-20260611-155521.utf8'),
    [string]$OutputDir = (Join-Path (Split-Path -Parent $PSScriptRoot) 'data'),
    [string]$MySqlContainer = 'nengtiao-analysis-mysql57',
    [string]$MySqlUser = 'root',
    [string]$MySqlPassword = $env:NENGTIAO_MYSQL_PASSWORD,
    [int]$SampleLimit = 10,
    [switch]$SkipDockerSamples
)

$ErrorActionPreference = 'Stop'

function Resolve-ExistingPath {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        throw "路径不存在: $Path"
    }
    return (Resolve-Path -LiteralPath $Path).Path
}

function Import-TsvNoHeader {
    param(
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][string[]]$Headers
    )
    if (-not (Test-Path -LiteralPath $Path)) { return @() }
    $lines = @(Get-Content -LiteralPath $Path | Where-Object { $_ -ne '' })
    if ($lines.Count -eq 0) { return @() }
    return @($lines | ConvertFrom-Csv -Delimiter "`t" -Header $Headers)
}

function Get-Domain {
    param([string]$Database, [string]$Table)
    $value = "$Database.$Table"
    $rules = [ordered]@{
        '账号' = '(?i)(account|user|auth|credential|password|passwd|aaa|账号|用户|认证|授权)'
        '拓扑' = '(?i)(topo|loop|link|lldp|dcn|neighbor|nei|bbinfo|拓扑|环|链路)'
        '端口' = '(?i)(port|intf|interface|ifdescr|接口|端口)'
        '设备' = '(?i)(device|devid|dev_|node|neinfo|网元|设备)'
        '资源' = '(?i)(resource|res_|hwinfo|slot|board|card|chassis|资源|机框|槽位|板卡)'
        '告警' = '(?i)(alarm|ala_|告警)'
        '任务' = '(?i)(task|job|schedule|record|history|worksheet|工单|任务|调度)'
    }
    foreach ($entry in $rules.GetEnumerator()) {
        if ($value -match $entry.Value) { return $entry.Key }
    }
    return '其他'
}

function Test-HistoricalTable {
    param([string]$Table)
    return ($Table -match '(?i)(^bak_|_bak$|_bak_|backup|tmp|temp|old|copy|test|err_|del_|_del|_right$|_left$|备份|临时|测试|历史|20\d{6}|202\d{5}|_\d{8}|_\d{6})')
}

function Test-SensitiveColumn {
    param([string]$Column)
    return ($Column -match '(?i)(password|passwd|pwd|snmp|community|token|secret|credential|authpassword|privpassword|enablepasswd|key|密钥|密码|口令)')
}

function Normalize-RelationField {
    param([string]$Column)
    $c = $Column.ToLowerInvariant()
    $c = $c -replace '^(a|b|b1|b2|local|peer|src|dst|source|target|s|e)', ''
    $c = $c -replace '^(dev|device)id$', 'devid'
    $c = $c -replace '^id$', 'id'
    return $c
}

function Escape-MySqlName {
    param([string]$Name)
    return '`' + ($Name -replace '`','``') + '`'
}

function Invoke-MySqlTableSample {
    param(
        [string]$Database,
        [string]$Table,
        [object[]]$Columns
    )
    if ($SkipDockerSamples -or [string]::IsNullOrWhiteSpace($MySqlPassword)) { return @() }
    $dbName = Escape-MySqlName $Database
    $tableName = Escape-MySqlName $Table
    $sql = "SELECT * FROM $dbName.$tableName LIMIT $SampleLimit;"
    $args = @(
        'exec',
        '-e', "MYSQL_PWD=$MySqlPassword",
        $MySqlContainer,
        'mysql',
        "-u$MySqlUser",
        '--batch',
        '--raw',
        '--skip-column-names',
        '-e',
        $sql
    )
    try {
        $rows = @(& docker @args 2>$null)
        if ($LASTEXITCODE -ne 0) { return @() }
    } catch {
        return @()
    }
    $result = [System.Collections.Generic.List[object]]::new()
    $columnNames = @($Columns | Sort-Object {[int]$_.Position} | Select-Object -ExpandProperty Column)
    foreach ($row in $rows) {
        $values = @($row -split "`t", -1)
        $item = [ordered]@{}
        for ($i = 0; $i -lt $columnNames.Count -and $i -lt $values.Count; $i++) {
            $name = $columnNames[$i]
            $value = $values[$i]
            if (Test-SensitiveColumn $name) {
                $item[$name] = if ([string]::IsNullOrEmpty($value) -or $value -eq 'NULL') { $value } else { '***MASKED***' }
            } else {
                $item[$name] = $value
            }
        }
        $result.Add([pscustomobject]$item)
    }
    return @($result)
}

function Split-SqlValues {
    param([string]$Text)
    $rows = [System.Collections.Generic.List[object]]::new()
    $currentRow = [System.Collections.Generic.List[string]]::new()
    $current = [System.Text.StringBuilder]::new()
    $inString = $false
    $escape = $false
    $depth = 0
    for ($i = 0; $i -lt $Text.Length; $i++) {
        $ch = $Text[$i]
        if ($inString) {
            if ($escape) {
                [void]$current.Append($ch)
                $escape = $false
                continue
            }
            if ($ch -eq '\') {
                $escape = $true
                continue
            }
            if ($ch -eq "'") {
                $inString = $false
                continue
            }
            [void]$current.Append($ch)
            continue
        }
        if ($ch -eq "'") {
            $inString = $true
            continue
        }
        if ($ch -eq '(') {
            if ($depth -eq 0) {
                $currentRow = [System.Collections.Generic.List[string]]::new()
                [void]$current.Clear()
            } else {
                [void]$current.Append($ch)
            }
            $depth++
            continue
        }
        if ($ch -eq ')') {
            $depth--
            if ($depth -eq 0) {
                $currentRow.Add($current.ToString().Trim())
                $rows.Add([pscustomobject]@{ Values = @($currentRow) })
                [void]$current.Clear()
            } else {
                [void]$current.Append($ch)
            }
            continue
        }
        if ($ch -eq ',' -and $depth -eq 1) {
            $currentRow.Add($current.ToString().Trim())
            [void]$current.Clear()
            continue
        }
        if ($depth -gt 0) {
            [void]$current.Append($ch)
        }
    }
    return @($rows)
}

function Read-SqlSampleRows {
    param(
        [string]$SampleFile,
        [object[]]$Columns
    )
    if (-not (Test-Path -LiteralPath $SampleFile)) { return @() }
    $text = Get-Content -LiteralPath $SampleFile -Raw
    $result = [System.Collections.Generic.List[object]]::new()
    $matches = [regex]::Matches($text, '(?is)INSERT\s+INTO\s+`[^`]+`\s*\((?<cols>.*?)\)\s+VALUES\s*(?<values>.*?);')
    foreach ($match in $matches) {
        if ($result.Count -ge $SampleLimit) { break }
        $columnNames = @([regex]::Matches($match.Groups['cols'].Value, '`([^`]+)`') | ForEach-Object { $_.Groups[1].Value })
        if ($columnNames.Count -eq 0) {
            $columnNames = @($Columns | Sort-Object {[int]$_.Position} | Select-Object -ExpandProperty Column)
        }
        $valueRows = @(Split-SqlValues $match.Groups['values'].Value)
        foreach ($row in $valueRows) {
            if ($result.Count -ge $SampleLimit) { break }
            $values = @($row.Values)
            $item = [ordered]@{}
            for ($i = 0; $i -lt $columnNames.Count -and $i -lt $values.Count; $i++) {
                $name = $columnNames[$i]
                $value = $values[$i]
                if ($value -eq 'NULL') { $value = $null }
                if (Test-SensitiveColumn $name) {
                    $item[$name] = if ($null -eq $value -or $value -eq '') { $value } else { '***MASKED***' }
                } else {
                    $item[$name] = $value
                }
            }
            $result.Add([pscustomobject]$item)
        }
    }
    return @($result)
}

function Add-Relation {
    param(
        [System.Collections.Generic.List[object]]$List,
        [System.Collections.Generic.HashSet[string]]$Keys,
        [string]$Source,
        [string]$Target,
        [string]$Type,
        [string]$Evidence,
        [string]$Detail,
        [double]$Confidence = 0.5,
        [string[]]$Fields = @(),
        [string]$Scenario = '',
        [bool]$Curated = $false
    )
    if ($Source -eq $Target) { return }
    $key = "$Source|$Target|$Type|$Detail"
    if (-not $Keys.Add($key)) { return }
    $List.Add([pscustomobject]@{
        source = $Source
        target = $Target
        type = $Type
        evidence = $Evidence
        confidence = $Confidence
        detail = $Detail
        fields = @($Fields)
        scenario = $Scenario
        curated = $Curated
    })
}

$snapshot = Resolve-ExistingPath $SnapshotPath
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

Write-Host "读取快照: $snapshot"
$tables = Import-TsvNoHeader (Join-Path $snapshot 'manifest\tables.tsv') @('Database','Table','Type','Engine','EstimatedRows','Collation','CreateTime','UpdateTime')
$databasesRaw = Import-TsvNoHeader (Join-Path $snapshot 'manifest\databases.tsv') @('Database')
$columns = Import-TsvNoHeader (Join-Path $snapshot 'metadata\columns.tsv') @('Database','Table','Position','Column','ColumnType','Nullable','Default','Key','Extra','Comment')
$indexes = Import-TsvNoHeader (Join-Path $snapshot 'metadata\indexes.tsv') @('Database','Table','IndexName','NonUnique','SeqInIndex','Column','Collation','Cardinality','IndexType')
$foreignKeys = Import-TsvNoHeader (Join-Path $snapshot 'metadata\foreign-keys.tsv') @('Database','Table','Constraint','Column','RefDatabase','RefTable','RefColumn','Position')
$viewDeps = Import-TsvNoHeader (Join-Path $snapshot 'metadata\view-dependencies.tsv') @('ViewDatabase','View','TableDatabase','Table')
$samplePlan = Import-TsvNoHeader (Join-Path $snapshot 'manifest\sample-plan.tsv') @('Database','Table','OrderRule','OrderColumn','SampleSql')
$failures = Import-TsvNoHeader (Join-Path $snapshot 'manifest\failures.tsv') @('Stage','Database','Table','Reason')

$businessTables = @($tables | Where-Object { $_.Database -notin @('information_schema','performance_schema','sys','mysql') })
$businessDatabaseNames = @($databasesRaw |
    Where-Object { $_.Database -and $_.Database -ne 'database' -and $_.Database -notin @('information_schema','performance_schema','sys','mysql') } |
    Select-Object -ExpandProperty Database)
$columnMap = @{}
foreach ($column in $columns) {
    $key = "$($column.Database).$($column.Table)".ToLowerInvariant()
    if (-not $columnMap.ContainsKey($key)) {
        $columnMap[$key] = [System.Collections.Generic.List[object]]::new()
    }
    $columnMap[$key].Add($column)
}

$indexMap = @{}
foreach ($index in $indexes) {
    $key = "$($index.Database).$($index.Table)".ToLowerInvariant()
    if (-not $indexMap.ContainsKey($key)) {
        $indexMap[$key] = [System.Collections.Generic.List[object]]::new()
    }
    $indexMap[$key].Add($index)
}

$samplePlanMap = @{}
foreach ($plan in $samplePlan) {
    $samplePlanMap["$($plan.Database).$($plan.Table)".ToLowerInvariant()] = $plan
}

$failureMap = @{}
foreach ($failure in $failures) {
    if ($failure.Database -and $failure.Table) {
        $failureMap["$($failure.Database).$($failure.Table)".ToLowerInvariant()] = $failure.Reason
    }
}

$tableObjects = [System.Collections.Generic.List[object]]::new()
foreach ($table in $businessTables) {
    $fullName = "$($table.Database).$($table.Table)"
    $key = $fullName.ToLowerInvariant()
    $tableColumns = if ($columnMap.ContainsKey($key)) { @($columnMap[$key] | Sort-Object {[int]$_.Position}) } else { @() }
    $tableIndexes = if ($indexMap.ContainsKey($key)) { @($indexMap[$key]) } else { @() }
    $indexObjects = @($tableIndexes | Group-Object IndexName | ForEach-Object {
        $parts = @($_.Group | Sort-Object {[int]$_.SeqInIndex})
        [pscustomobject]@{
            name = $_.Name
            unique = ($parts[0].NonUnique -eq '0')
            columns = @($parts | Select-Object -ExpandProperty Column)
            cardinality = $parts[0].Cardinality
            type = $parts[0].IndexType
        }
    })
    $primaryKeys = @($tableColumns | Where-Object { $_.Key -eq 'PRI' } | Select-Object -ExpandProperty Column)
    $sensitiveColumns = @($tableColumns | Where-Object { Test-SensitiveColumn $_.Column } | Select-Object -ExpandProperty Column)
    $plan = if ($samplePlanMap.ContainsKey($key)) { $samplePlanMap[$key] } else { $null }
    $samplePath = Join-Path $snapshot ("samples\$($table.Database)\$($table.Table).sql")
    $tableObjects.Add([pscustomobject]@{
        id = $fullName
        database = $table.Database
        name = $table.Table
        type = $table.Type
        domain = Get-Domain $table.Database $table.Table
        engine = $table.Engine
        estimatedRows = [int64]($table.EstimatedRows -as [int64])
        collation = $table.Collation
        createTime = $table.CreateTime
        updateTime = $table.UpdateTime
        primaryKeys = @($primaryKeys)
        indexes = @($indexObjects)
        columns = @($tableColumns | ForEach-Object {
            [pscustomobject]@{
                name = $_.Column
                type = $_.ColumnType
                nullable = $_.Nullable
                key = $_.Key
                extra = $_.Extra
                comment = $_.Comment
                sensitive = (Test-SensitiveColumn $_.Column)
            }
        })
        columnCount = $tableColumns.Count
        sample = [pscustomobject]@{
            available = (Test-Path -LiteralPath $samplePath)
            orderRule = if ($plan) { $plan.OrderRule } else { '' }
            orderColumn = if ($plan) { $plan.OrderColumn } else { '' }
            file = if (Test-Path -LiteralPath $samplePath) { "samples/$($table.Database)/$($table.Table).sql" } else { '' }
        }
        historical = (Test-HistoricalTable $table.Table)
        sensitiveColumns = @($sensitiveColumns)
        failure = if ($failureMap.ContainsKey($key)) { $failureMap[$key] } else { '' }
    })
}

Write-Host "构建表对象: $($tableObjects.Count)"

$relations = [System.Collections.Generic.List[object]]::new()
$relationKeys = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

foreach ($fk in $foreignKeys) {
    Add-Relation $relations $relationKeys "$($fk.Database).$($fk.Table)" "$($fk.RefDatabase).$($fk.RefTable)" '外键确认' '数据库元数据' "$($fk.Column) -> $($fk.RefColumn)" 1.0 @($fk.Column,$fk.RefColumn)
}

foreach ($dep in $viewDeps) {
    Add-Relation $relations $relationKeys "$($dep.ViewDatabase).$($dep.View)" "$($dep.TableDatabase).$($dep.Table)" 'SQL/视图确认' 'metadata/view-dependencies.tsv' '视图依赖' 0.95 @()
}

# 解析视图 SQL 和例程 SQL 中的 FROM/JOIN 引用，补齐 metadata 中可能为空的 SQL 依赖。
$sqlFiles = @()
foreach ($dir in @('schema\local-compatible','schema\raw')) {
    $root = Join-Path $snapshot $dir
    if (Test-Path -LiteralPath $root) {
        $sqlFiles += @(Get-ChildItem -LiteralPath $root -Recurse -File -Include '03-views.sql','04-routines-events.sql')
    }
}
$knownTables = @{}
foreach ($table in $tableObjects) { $knownTables[$table.id.ToLowerInvariant()] = $true }
foreach ($file in $sqlFiles) {
    $db = Split-Path -Leaf (Split-Path -Parent $file.FullName)
    $text = Get-Content -LiteralPath $file.FullName -Raw
    $currentObject = $null
    if ($text -match '(?is)CREATE\s+.*?(VIEW|PROCEDURE|FUNCTION|EVENT)\s+`?([A-Za-z0-9_]+)`?') {
        $currentObject = "$db.$($Matches[2])"
    }
    if (-not $currentObject) { continue }
    $matches = [regex]::Matches($text, '(?is)\b(?:FROM|JOIN)\s+`?([A-Za-z0-9_]+)`?(?:\.`?([A-Za-z0-9_\-\.]+)`?)?')
    foreach ($m in $matches) {
        $first = $m.Groups[1].Value
        $second = $m.Groups[2].Value
        $target = if ($second) { "$first.$second" } else { "$db.$first" }
        if ($knownTables.ContainsKey($target.ToLowerInvariant())) {
            Add-Relation $relations $relationKeys $currentObject $target 'SQL/视图确认' $file.Name 'FROM/JOIN 引用' 0.9 @()
        }
    }
}

# 核心业务链路，作为人工整理后的高价值入口。仍标为推断，避免冒充外键。
$curatedRelations = @(
    @('servopen.loopdevinfo','servopen.device','字段与命名推断','核心拓扑链路','ADEVICEID/B1DEVICEID/B2DEVICEID -> DEVICEID',0.82,'ADEVICEID','B1DEVICEID','B2DEVICEID','DEVICEID','IPRAN 拓扑'),
    @('servopen.bbinfo','servopen.device','字段与命名推断','BB 对链路','B1DEVICEID/B2DEVICEID -> DEVICEID',0.82,'B1DEVICEID','B2DEVICEID','DEVICEID','IPRAN 拓扑'),
    @('servopen.ipranlooptopo','servopen.device','字段与命名推断','拓扑渲染链路','BDEVICEID/SDEVNEIP/EDEVNEIP -> DEVICEID/NEIP',0.78,'BDEVICEID','SDEVNEIP','EDEVNEIP','DEVICEID','NEIP','IPRAN 拓扑'),
    @('servopen.ipranloopinfochange','servopen.ipranlooptopo','字段与命名推断','拓扑变更链路','BDEVICEID/BPORT -> BDEVICEID/BPORT',0.72,'BDEVICEID','BPORT','IPRAN 拓扑'),
    @('res.rm_res_hwinfo','res.cm_res_device','字段与命名推断','设备硬件归属','devid -> devid',0.82,'devid','资源设备'),
    @('res.rm_res_intf','res.cm_res_device','字段与命名推断','设备端口归属','devid -> devid',0.82,'devid','资源设备'),
    @('res.rm_res_lldplocalcli','res.cm_res_device','字段与命名推断','LLDP 本端设备','devid -> devid',0.78,'devid','LLDP/二层拓扑'),
    @('res.rm_res_lldppeercli','res.cm_res_device','字段与命名推断','LLDP 对端设备','localdevid/peerdevid -> devid',0.78,'localdevid','peerdevid','devid','LLDP/二层拓扑'),
    @('res.rm_res_lldpl2topocli','res.cm_res_device','字段与命名推断','LLDP 二层拓扑','adevid/bdevid -> devid',0.78,'adevid','bdevid','devid','LLDP/二层拓扑'),
    @('res.rm_res_l2topo','res.cm_res_device','字段与命名推断','二层拓扑链路','adevid/bdevid -> devid',0.78,'adevid','bdevid','devid','LLDP/二层拓扑'),
    @('res.cm_res_devauth','res.cm_res_device','字段与命名推断','账号授权范围','devid 多值字段 -> devid',0.62,'devid','账号授权')
)
foreach ($r in $curatedRelations) {
    $fields = @($r[6..($r.Length - 2)])
    $scenario = $r[$r.Length - 1]
    Add-Relation $relations $relationKeys $r[0] $r[1] $r[2] $r[3] $r[4] ([double]$r[5]) $fields $scenario $true
}

# 通用弱关系：只在同库内、非历史表之间，根据 ID 类字段和主键/索引字段生成候选。
$tableById = @{}
foreach ($table in $tableObjects) { $tableById[$table.id.ToLowerInvariant()] = $table }
$targetFields = @{}
foreach ($table in $tableObjects) {
    if ($table.historical) { continue }
    foreach ($col in $table.columns) {
        if ($col.key -eq 'PRI' -or $col.name -match '(?i)(^devid$|^deviceid$|^nodeid$|^rmuid$|^tid$|^ruleid$|^linkid$)') {
            $norm = Normalize-RelationField $col.name
            $key = "$($table.database)|$norm"
            if (-not $targetFields.ContainsKey($key)) { $targetFields[$key] = [System.Collections.Generic.List[object]]::new() }
            $targetFields[$key].Add([pscustomobject]@{ table = $table.id; column = $col.name; domain = $table.domain })
        }
    }
}

$genericCount = 0
$genericLimit = 3000
foreach ($table in $tableObjects) {
    if ($table.historical -or $genericCount -ge $genericLimit) { continue }
    foreach ($col in $table.columns) {
        if ($col.name -notmatch '(?i)(id$|_id$|devid|deviceid|nodeid|rmuid|tid|ruleid|linkid)') { continue }
        $norm = Normalize-RelationField $col.name
        $key = "$($table.database)|$norm"
        if (-not $targetFields.ContainsKey($key)) { continue }
        foreach ($target in @($targetFields[$key] | Select-Object -First 5)) {
            if ($target.table -eq $table.id) { continue }
            Add-Relation $relations $relationKeys $table.id $target.table '字段与命名推断' '同库ID字段候选' "$($col.name) -> $($target.column)，待业务和样例复核" 0.45 @($col.name,$target.column)
            $genericCount++
            if ($genericCount -ge $genericLimit) { break }
        }
        if ($genericCount -ge $genericLimit) { break }
    }
}

Write-Host "构建关系: $($relations.Count)"

$coreTableIds = @(
    'servopen.device',
    'servopen.loopdevinfo',
    'servopen.bbinfo',
    'servopen.ipranlooptopo',
    'servopen.ipranloopinfochange',
    'res.cm_res_device',
    'res.cm_res_devauth',
    'res.rm_res_hwinfo',
    'res.rm_res_intf',
    'res.rm_res_lldplocalcli',
    'res.rm_res_lldppeercli',
    'res.rm_res_lldpl2topocli',
    'res.rm_res_l2topo'
)

$samples = [ordered]@{}
foreach ($id in $coreTableIds) {
    $key = $id.ToLowerInvariant()
    if (-not $tableById.ContainsKey($key) -or -not $columnMap.ContainsKey($key)) { continue }
    $db, $tb = $id.Split('.', 2)
    $rows = Invoke-MySqlTableSample $db $tb @($columnMap[$key])
    if (@($rows).Count -eq 0) {
        $sampleFile = Join-Path $snapshot "samples\$db\$tb.sql"
        $rows = Read-SqlSampleRows $sampleFile @($columnMap[$key])
    }
    $samples[$id] = @($rows)
}

$databases = [System.Collections.Generic.List[object]]::new()
$tableGroupsByDb = @{}
foreach ($group in ($tableObjects | Group-Object database)) {
    $tableGroupsByDb[$group.Name] = @($group.Group)
}
foreach ($dbName in ($businessDatabaseNames | Sort-Object)) {
    $groupTables = if ($tableGroupsByDb.ContainsKey($dbName)) { @($tableGroupsByDb[$dbName]) } else { @() }
    $domainCounts = [ordered]@{}
    foreach ($domainGroup in ($groupTables | Group-Object domain | Sort-Object Name)) {
        $domainCounts[$domainGroup.Name] = $domainGroup.Count
    }
    $typeCounts = [ordered]@{}
    foreach ($typeGroup in ($groupTables | Group-Object type | Sort-Object Name)) {
        $typeCounts[$typeGroup.Name] = $typeGroup.Count
    }
    $databases.Add([pscustomobject]@{
        name = $dbName
        tableCount = @($groupTables | Where-Object type -eq 'BASE TABLE').Count
        objectCount = $groupTables.Count
        historicalCount = @($groupTables | Where-Object historical).Count
        domains = $domainCounts
        types = $typeCounts
        focus = ($dbName -in @('servopen','res'))
    })
}

$scenarios = @(
    [pscustomobject]@{
        id = 'ipran-topology'
        title = 'IPRAN 拓扑定位链路'
        description = '用于定位 A 设备存在但页面搜不到、BB 对不同步、拓扑不渲染等问题。'
        nodes = @('servopen.device','servopen.loopdevinfo','servopen.bbinfo','servopen.ipranlooptopo','servopen.ipranloopinfochange')
        checks = @(
            '先确认 servopen.device 中 DEVICEID、NEIP、LOOPADDRESS、CHANGETYPE。',
            '再查 loopdevinfo 的 ADEVICEID、B1DEVICEID、B2DEVICEID、STATUS。',
            '核对 bbinfo 的 B1/B2 设备和端口。',
            '最后看 ipranlooptopo 的 SEGSTATUS、SSTATUS、ESTATUS，特别注意 DEL 状态。'
        )
    },
    [pscustomobject]@{
        id = 'res-device-resource'
        title = '资源设备-硬件-端口链路'
        description = '用于定位资源库设备、板卡、端口、接口采集关系。'
        nodes = @('res.cm_res_device','res.rm_res_hwinfo','res.rm_res_intf')
        checks = @(
            'cm_res_device.devid 是资源设备主键。',
            'rm_res_hwinfo 以 devid + hwid 归属硬件。',
            'rm_res_intf 以 devid + ifdescr 归属接口。'
        )
    },
    [pscustomobject]@{
        id = 'res-lldp-l2topo'
        title = 'LLDP/二层拓扑链路'
        description = '用于定位 LLDP 本端、对端、二层拓扑关系。'
        nodes = @('res.cm_res_device','res.rm_res_lldplocalcli','res.rm_res_lldppeercli','res.rm_res_lldpl2topocli','res.rm_res_l2topo')
        checks = @(
            'localdevid/devid 指本端设备。',
            'peerdevid/bdevid 指对端设备。',
            'downport/upport/localport/peerport 需要结合端口表复核。'
        )
    },
    [pscustomobject]@{
        id = 'res-auth'
        title = '账号授权范围链路'
        description = '用于查看资源库用户、节点、厂家、设备授权范围。'
        nodes = @('res.cm_res_devauth','res.cm_res_device')
        checks = @(
            'cm_res_devauth.devid 是多值字段，ALL 表示全部。',
            '该关系不能按普通外键理解，需要按授权规则解析。'
        )
    }
)

$servopenFkCount = @($foreignKeys | Where-Object { $_.Database -eq 'servopen' -or $_.RefDatabase -eq 'servopen' }).Count
$resFkCount = @($foreignKeys | Where-Object { $_.Database -eq 'res' -or $_.RefDatabase -eq 'res' }).Count

$payload = [ordered]@{
    generatedAt = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')
    snapshot = [pscustomObject]@{
        path = $snapshot
        databaseCount = @($databases).Count
        objectCount = $tableObjects.Count
        businessObjectCount = $businessTables.Count
        servopenBaseTables = @($tableObjects | Where-Object { $_.database -eq 'servopen' -and $_.type -eq 'BASE TABLE' }).Count
        resBaseTables = @($tableObjects | Where-Object { $_.database -eq 'res' -and $_.type -eq 'BASE TABLE' }).Count
        servopenForeignKeys = $servopenFkCount
        resForeignKeys = $resFkCount
        relationCount = $relations.Count
        samplePolicy = '核心表脱敏内置；其他表显示样例文件状态。'
    }
    facts = @(
        'servopen/res 没有显式外键，关系需要分层标注。',
        '样例值来自每表最多 10 条，不成组抽样，样例不匹配不能证明无关系。',
        '备份/临时/历史表默认隐藏，但仍可搜索查看。',
        '密码、SNMP、community、token 等敏感字段在样例中默认脱敏。'
    )
    databases = @($databases)
    tables = @($tableObjects)
    relations = @($relations)
    scenarios = @($scenarios)
    samples = $samples
}

$jsonPath = Join-Path $OutputDir 'nengtiao-workbench-data.json'
$json = $payload | ConvertTo-Json -Depth 12
$json | Set-Content -LiteralPath $jsonPath -Encoding utf8

$jsPath = Join-Path $OutputDir 'nengtiao-workbench-data.js'
("window.NENGTIAO_WORKBENCH_DATA = " + $json + ";") | Set-Content -LiteralPath $jsPath -Encoding utf8

$summaryPath = Join-Path $OutputDir '生成摘要.md'
$summary = @(
    '# 能调数据库实体关系工作台数据摘要'
    ''
    "- 生成时间：$($payload.generatedAt)"
    "- 快照目录：$snapshot"
    "- 业务库数量：$($payload.snapshot.databaseCount)"
    "- 表/视图数量：$($payload.snapshot.objectCount)"
    "- servopen 基础表：$($payload.snapshot.servopenBaseTables)"
    "- res 基础表：$($payload.snapshot.resBaseTables)"
    "- servopen 显式外键：$servopenFkCount"
    "- res 显式外键：$resFkCount"
    "- 关系数量：$($relations.Count)"
    "- 样例策略：$($payload.snapshot.samplePolicy)"
    ''
    '## 注意'
    ''
    'servopen 和 res 当前没有显式外键。页面里的弱关系必须按证据等级理解，不能直接当成数据库约束。'
) -join [Environment]::NewLine
$summary | Set-Content -LiteralPath $summaryPath -Encoding utf8

Write-Host "已生成: $jsonPath"
Write-Host "已生成: $jsPath"
Write-Host "已生成: $summaryPath"
