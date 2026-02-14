import { useAppStore } from '@/stores/appStore';
import { useTreeSync } from '@/hooks/useTreeSync';
import { ChatView } from '@/components/ChatView';
import { DAGCanvas } from '@/components/DAGCanvas';
import { ContextLens } from '@/components/ContextLens';
import { GitBranch, FolderOpen, ChevronDown, TreePine } from 'lucide-react';
import './App.css';

function App() {
  // Real-time sync with MCP server
  const { switchProject } = useTreeSync();

  const {
    projectRoot,
    setProjectRoot,
    availableProjects,
    error,
  } = useAppStore();

  // Derive current project name from path
  const currentProjectName = (() => {
    if (!projectRoot) return 'No project';
    const match = availableProjects.find(p => p.path === projectRoot);
    if (match) return match.name;
    // Fallback: extract last folder
    const parts = projectRoot.replace(/\\/g, '/').split('/');
    return parts[parts.length - 1] || projectRoot;
  })();

  const handleProjectSwitch = (newPath: string) => {
    setProjectRoot(newPath);
    switchProject(newPath);
  };

  return (
    <div className="app">
      <header className="app-header">
        <div className="logo">
          <GitBranch size={24} />
          <h1>Context Tree</h1>
        </div>
        <div className="header-info">
          {/* Project Picker */}
          <div className="project-picker">
            <TreePine size={14} />
            <select
              className="project-select"
              value={projectRoot}
              onChange={(e) => handleProjectSwitch(e.target.value)}
            >
              {availableProjects.length === 0 && (
                <option value={projectRoot}>{currentProjectName}</option>
              )}
              {availableProjects.map((proj) => (
                <option key={proj.path} value={proj.path}>
                  {proj.name}{proj.hasTree ? '' : ' (new)'}
                </option>
              ))}
            </select>
            <ChevronDown size={14} className="select-arrow" />
          </div>
          <span className="project-path">
            <FolderOpen size={14} />
            {projectRoot || 'No project'}
          </span>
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
