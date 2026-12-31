import { Button, NonIdealState } from "@blueprintjs/core";
import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode; name: string };
type State = { error?: Error };

export class AppBoundary extends Component<Props, State> {
	state: State = {};

	static getDerivedStateFromError(error: Error): State {
		return { error };
	}

	componentDidCatch(error: Error, info: ErrorInfo) {
		console.error(`${this.props.name} failed to render`, error, info.componentStack);
	}

	render() {
		const { error } = this.state;
		if (!error) return this.props.children;
		return (
			<NonIdealState
				className="gx-app-error"
				icon="error"
				title={`${this.props.name} hit an error`}
				description={error.message || "Something went wrong while drawing this app."}
				action={<Button icon="refresh" text="Reload" onClick={() => location.reload()} />}
			/>
		);
	}
}
