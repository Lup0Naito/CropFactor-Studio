import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { isMacPlatform } from './utils/platform';
import './styles/app.css';

document.documentElement.dataset.platform = isMacPlatform() ? 'darwin' : 'other';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
