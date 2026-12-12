import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { ErrorBoundary } from './components/common/ErrorBoundary.jsx';
import { installDiagnosticsCapture } from './lib/diagnostics.js';
import './styles/index.css';

// Copy Diagnostics: the page's problems are kept in memory from here on —
// before the first render, so an error the first render meets is kept too.
// Here and nowhere else: the Node suites import the stores, never this file,
// so their own console stubs stay as they are (src/lib/diagnostics.js).
installDiagnosticsCapture();

// The boundary is outside everything App draws: an error thrown while drawing
// leaves its own small page with Copy Diagnostics instead of an empty window
// (src/components/common/ErrorBoundary.jsx).
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
