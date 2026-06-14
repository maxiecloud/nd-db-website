import React from 'react';
import { useEffect } from 'react';
import { WORKBENCH_MARKUP } from './workbenchMarkup.js';
import { initWorkbenchController } from './workbenchController.js';

export function ThemeToggle() {
  return (
    <button className="theme-toggle" id="themeToggle" type="button" aria-label="切换为黑色主题" title="切换白色/黑色主题">
      <span className="theme-toggle-icon" aria-hidden="true">◐</span>
      <span className="theme-toggle-text">黑色</span>
    </button>
  );
}

export function ChatView() {
  return null;
}

export function WorkbenchView() {
  return null;
}

export function useWorkbenchController() {
  useEffect(() => {
    initWorkbenchController();
  }, []);
}

export default function App() {
  useWorkbenchController();

  return (
    <>
      <ThemeToggle />
      <div dangerouslySetInnerHTML={{ __html: WORKBENCH_MARKUP }} />
    </>
  );
}
