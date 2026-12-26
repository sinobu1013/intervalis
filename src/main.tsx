import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { PhaseOverlayApp } from "./features/overlay/PhaseOverlayApp";
import { PreCountdownToastApp } from "./features/overlay/PreCountdownToastApp";
import "./index.css";

/**
 * マルチウィンドウ起動時の `<App />` 多重起動防止分岐。
 *
 * 全画面通知オーバーレイ（`?view=phase-overlay`）や 10 秒前予告小窓（`?view=pre-countdown-toast`）は
 * メインウィンドウと同一の `index.html` を読み込むが、SQLite 接続・`useTimer`・`useBreakGuard` を
 * 二重起動してはならない。URL クエリ `view` を判定し、軽量専用 UI のみをマウントする。
 */
function resolveRootView(): React.ReactElement {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view");

  if (view === "phase-overlay") {
    return <PhaseOverlayApp />;
  }
  if (view === "pre-countdown-toast") {
    return <PreCountdownToastApp />;
  }
  return <App />;
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>{resolveRootView()}</React.StrictMode>,
);
