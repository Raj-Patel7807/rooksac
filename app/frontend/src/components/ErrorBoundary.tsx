import React from "react";

interface State {
    error: Error | null;
}

/** Shows a recovery message instead of a blank page; the error is still logged to the console. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
    state: State = { error: null };

    static getDerivedStateFromError(error: Error): State {
        return { error };
    }

    componentDidCatch(error: Error, info: React.ErrorInfo) {
        console.error("Unhandled UI error", error, info.componentStack);
    }

    render() {
        if (!this.state.error) return this.props.children;
        return (
            <div role="alert" className="mx-auto mt-16 max-w-md rounded-card border border-danger/50 bg-surface p-6 text-center">
                <h2 className="text-lg font-semibold text-fg">Something went wrong</h2>
                <p className="mt-2 text-sm text-muted">{this.state.error.message}</p>
                <button
                    type="button"
                    onClick={() => this.setState({ error: null })}
                    className="mt-4 h-9 rounded-control bg-accent px-4 text-sm font-semibold text-on-accent hover:bg-accent-strong"
                >
                    Try again
                </button>
            </div>
        );
    }
}
