import { Component } from "react";
import ErrorFallback from "./ErrorFallback";

// Catches an error while a page is drawn and shows ErrorFallback instead of a
// blank (white) page. resetKey: when it changes (for example the user goes to
// another page) the boundary tries again.
class ErrorBoundary extends Component {
    constructor(props) {
        super(props);

        this.state = { error: null };
    }

    static getDerivedStateFromError(error) {
        return { error };
    }

    componentDidCatch(error, info) {
        console.error("The page crashed:", error, info.componentStack);
    }

    componentDidUpdate(previousProps) {
        if (
            this.state.error &&
            previousProps.resetKey !== this.props.resetKey
        ) {
            this.setState({ error: null });
        }
    }

    render() {
        if (this.state.error) {
            return (
                <ErrorFallback
                    error={this.state.error}
                    onRetry={() => this.setState({ error: null })}
                />
            );
        }

        return this.props.children;
    }
}

export default ErrorBoundary;
