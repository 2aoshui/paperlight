import { Component, Suspense, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  resetKey: string;
  children: ReactNode;
}

interface State {
  errorMessage: string | null;
}

export class ViewerErrorBoundary extends Component<Props, State> {
  state: State = { errorMessage: null };

  static getDerivedStateFromError(error: Error): State {
    return { errorMessage: error.message || '文档渲染出现异常' };
  }

  componentDidUpdate(prevProps: Props) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.errorMessage) {
      this.setState({ errorMessage: null });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Paperlight viewer error:', error, info);
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div className="pl-banner is-error">
          渲染当前文档时遇到问题：{this.state.errorMessage}
        </div>
      );
    }
    return (
      <Suspense fallback={<div className="pl-viewer-pending" role="status">正在打开文档…</div>}>
        {this.props.children}
      </Suspense>
    );
  }
}
