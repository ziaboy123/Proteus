import '@fontsource-variable/anybody/standard.css';
import '@fontsource-variable/hanken-grotesk';
import '@fontsource/caveat/600.css';
import './styles.css';
import { Component, type ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';

class Safe extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  render() {
    if (!this.state.broken) return this.props.children;
    return <div className="proteus"><main><section className="sheet"><div className="content"><h1 className="title big">Something went wrong.</h1><p className="lead">Refresh the page and try again. Your file hasn’t gone anywhere.</p></div></section></main></div>;
  }
}

createRoot(document.getElementById('root')!).render(<StrictMode><Safe><App /></Safe></StrictMode>);

// Quietly keeps a copy of the page and its converters, so it works with no internet next time.
if (import.meta.env.PROD && 'serviceWorker' in navigator && !(navigator as { connection?: { saveData?: boolean } }).connection?.saveData) {
  const keep = () => setTimeout(() => navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {}), 1500);
  if (document.readyState === 'complete') keep();
  else addEventListener('load', keep);
}
