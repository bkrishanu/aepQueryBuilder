import { Component } from 'react'

// ─── ErrorBoundary ───────────────────────────────────────────────────────────
// Without one, an error while rendering unmounts the whole app and leaves a
// blank page. This shows what happened and a way back instead. Query tabs and
// history are saved in the browser as they change, so reloading loses no SQL.
// The error itself goes only to the browser console: it can quote result values.
export default class ErrorBoundary extends Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error, info) {
    console.error('The page stopped because of an error:', error, info?.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="min-h-screen flex items-center justify-center p-6 bg-surface text-slate-700">
        <div className="max-w-md text-center space-y-3">
          <h1 className="text-lg font-semibold text-slate-900">Something went wrong</h1>
          <p className="text-sm">
            The page hit an error it could not recover from. Your query tabs are saved in this
            browser, so reloading keeps them. If this keeps happening, check that this site is
            allowed to store data (cookies and site data) in your browser settings.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-9 px-4 rounded-md border border-blue-700 bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
          >
            Reload
          </button>
        </div>
      </div>
    )
  }
}
