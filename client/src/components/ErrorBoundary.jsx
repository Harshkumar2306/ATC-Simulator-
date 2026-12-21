import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

class ErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false, errorMessage: '' };
    }

    static getDerivedStateFromError(error) {
        return {
            hasError: true,
            errorMessage: error?.message || 'Unexpected rendering error.'
        };
    }

    componentDidCatch(error, info) {
        console.error('ATC UI Error Boundary caught:', error, info);
    }

    handleReload = () => {
        window.location.reload();
    };

    render() {
        if (this.state.hasError) {
            return (
                <div className="min-h-screen bg-[#060b14] text-slate-200 flex items-center justify-center p-6 font-sans">
                    <div className="max-w-md w-full bg-slate-900/90 border border-red-500/40 rounded-2xl p-6 shadow-2xl text-center space-y-4">
                        <div className="mx-auto w-12 h-12 rounded-xl bg-red-950/70 border border-red-500/40 flex items-center justify-center">
                            <AlertTriangle className="w-6 h-6 text-red-400" />
                        </div>
                        <div>
                            <h1 className="text-lg font-bold text-slate-100">Display Subsystem Interrupted</h1>
                            <p className="text-xs font-mono text-slate-400 mt-2 break-words">
                                {this.state.errorMessage}
                            </p>
                        </div>
                        <button
                            onClick={this.handleReload}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-mono font-bold uppercase tracking-wider transition-colors"
                        >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Reload Console
                        </button>
                    </div>
                </div>
            );
        }
        return this.props.children;
    }
}

export default ErrorBoundary;
