import { useEffect } from 'react';
import { useAppStore } from '@/stores/appStore';
import { ChatView } from '@/components/ChatView';
import { DAGCanvas } from '@/components/DAGCanvas';
import { ContextLens } from '@/components/ContextLens';
import { GitBranch, FolderOpen, Plus } from 'lucide-react';
import './App.css';

function App() {
  const {
    projectRoot,
    setProjectRoot,
    isInitialized,
    initProject,
    loadStatus,
    loadCommits,
    loadBranches,
    loadPromptPack,
    currentBranch,
    error,
  } = useAppStore();

  // Initialize with current directory for demo
  useEffect(() => {
    // Use D:\ContextTree as default project for demo
    setProjectRoot('D:\\ContextTree');
  }, []);

  useEffect(() => {
    if (projectRoot && !isInitialized) {
      // Try to load existing project first
      loadStatus().then(() => {
        loadCommits();
        loadBranches();
        loadPromptPack();
      }).catch(() => {
        // Project not initialized yet
      });
    }
  }, [projectRoot]);

  const handleInit = async () => {
    await initProject();
    await loadPromptPack();
  };

  return (
    <div className="app">
      <header className="app-header">
        <div className="logo">
          <GitBranch size={24} />
          <h1>Context Git</h1>
        </div>
        <div className="header-info">
          <span className="project-path">
            <FolderOpen size={14} />
            {projectRoot || 'No project'}
          </span>
          {!isInitialized && (
            <button onClick={handleInit} className="init-btn">
              <Plus size={14} />
              Initialize
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="error-banner">
          {error}
        </div>
      )}

      <main className="app-main">
        <div className="panel dag-panel">
          <DAGCanvas />
        </div>
        <div className="panel chat-panel">
          <ChatView />
        </div>
        <div className="panel lens-panel">
          <ContextLens />
        </div>
      </main>
    </div>
  );
}

export default App;
