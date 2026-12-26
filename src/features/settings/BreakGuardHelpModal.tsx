import { useEffect } from "react";
import {
  Activity,
  Clock,
  Lock,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  ACTIVE_IDLE_THRESHOLD_MS,
  AUTO_PAUSE_POLL_INTERVAL_MS,
  AUTO_RESUME_IDLE_THRESHOLD_MS,
  BREAK_GUARD_THRESHOLDS,
  GRACE_PERIOD_SECONDS,
  NORMAL_POLL_INTERVAL_MS,
  UNSNOOZE_GRACE_MS,
} from "../timer/useBreakGuard";

interface BreakGuardHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

/**
 * 休憩無視検知システム（PC操作ガード）のアルゴリズムとプライバシー設計を、
 * 高校卒業レベルの数学（剰余演算・漸化式）と具体例で分かりやすく解説するモーダル。
 *
 * 外部の数式レンダリングライブラリは追加せず、完全オフライン構成とバンドル軽量化を維持するため
 * HTML の <sub>/<sup> と Tailwind CSS のみで数式ブロック・図解・シミュレーション表を構成している。
 */
export function BreakGuardHelpModal({
  isOpen,
  onClose,
}: BreakGuardHelpModalProps) {
  // PresetModal と統一した操作性にするため、表示中のみ Escape キーで閉じるリスナーを登録する
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const unsnoozeGraceSeconds = Math.round(UNSNOOZE_GRACE_MS / 1000);
  const autoResumeSeconds = Math.round(AUTO_RESUME_IDLE_THRESHOLD_MS / 1000);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="break-guard-help-title"
        className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 固定ヘッダー */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800/90 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <ShieldAlert className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="break-guard-help-title"
                className="text-base font-semibold text-slate-100"
              >
                休憩無視検知（PC操作ガード）の仕組み
              </h2>
              <p className="text-[11px] text-slate-400">
                プライバシー保護と誤検知防止アルゴリズムの解説
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* スクロール可能な本文 */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5 text-xs leading-relaxed text-slate-300">
          {/* 1. なぜこの機能があるのか & プライバシー保証 */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                1. なぜこの機能があるのか &amp; プライバシー保証
              </h3>
            </div>

            <p className="text-slate-300/90">
              休憩に入ったはずなのに「あと1行だけ」「返信だけ済ませてから」とそのまま作業を続け、気づけば次の作業時間になっていた――そんな「休憩の空振り」を防ぐための機能です。
            </p>

            <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/8 p-3.5 sm:grid-cols-2">
              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div>
                  <div className="font-semibold text-emerald-200">
                    キーボードフック不使用
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    <code className="text-slate-300">SetWindowsHookEx</code>{" "}
                    のような入力監視フックは一切使いません。
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div>
                  <div className="font-semibold text-emerald-200">
                    見るのは「経過時間」だけ
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Windows 標準 API から「最後の操作から何ミリ秒経ったか（
                    <code className="text-slate-300">idle_ms</code>
                    ）」という数値 1 つだけをメモリ上で参照します。
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div>
                  <div className="font-semibold text-emerald-200">
                    キー内容・アプリ名は非取得
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    押したキー、開いているアプリ名、ウィンドウタイトル、画面内容は一切取得・保存しません。
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div>
                  <div className="font-semibold text-emerald-200">
                    完全オフライン動作
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    外部サーバーへの通信は一切なく、監視不要時（作業中・待機中・OFF時）はバックグラウンド監視も完全休止します。
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* 2. 無操作時間の計算（OS側の仕組み） */}
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-indigo-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                2. 無操作時間の計算（OS 側の仕組み）
              </h3>
            </div>

            <p className="text-slate-300/90">
              Rust バックグラウンド監視ループが、Windows の{" "}
              <code className="rounded bg-slate-950 px-1.5 py-0.5 text-slate-200">
                GetLastInputInfo
              </code>
              （最後の入力時刻）と{" "}
              <code className="rounded bg-slate-950 px-1.5 py-0.5 text-slate-200">
                GetTickCount
              </code>
              （現在時刻）の差から無操作時間{" "}
              <code className="rounded bg-slate-950 px-1.5 py-0.5 text-slate-200">
                idle_ms
              </code>{" "}
              を算出します。Rust 側で独立実行しているため、ウィンドウを最小化・非表示にしてもブラウザのタイマー間引きの影響を受けません。
            </p>

            {/* 数式風ブロック */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/80 px-4 py-3 text-center">
              <div className="font-mono text-sm tracking-wide text-indigo-200">
                <span>idle_ms</span>
                <span className="mx-2 text-slate-500">=</span>
                <span>
                  ( T<sub className="text-[10px]">now</sub> − T
                  <sub className="text-[10px]">last</sub> ) mod 2
                  <sup className="text-[10px]">32</sup>
                </span>
              </div>
              <p className="mt-1.5 text-[11px] text-slate-400">
                ※ 2<sup className="text-[10px]">32</sup> ミリ秒 ＝
                4,294,967,296 ms ≒{" "}
                <strong className="text-slate-200">約 49.71 日</strong>
              </p>
            </div>

            <p className="text-[11px] text-slate-400">
              Windows の起動経過カウンタは 32bit 符号なし整数のため約 49.7 日で{" "}
              <code className="text-slate-300">0</code>{" "}
              に戻ります。時計の文字盤で「11時から2時間後は1時」と計算するのと同じ剰余演算（Rust の{" "}
              <code className="text-slate-300">wrapping_sub</code>
              ）を使うため、PC を長期間再起動しなくても計算が破綻しません。さらに必ず{" "}
              <code className="text-slate-300">GetLastInputInfo</code> →{" "}
              <code className="text-slate-300">GetTickCount</code>{" "}
              の順に呼ぶことで、理論上「現在時刻が過去になる」逆転も防いでいます。
            </p>
          </section>

          {/* 3. 誤検知を防ぐ 3 段階アルゴリズム */}
          <section className="space-y-4">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                3. 誤検知を防ぐ 3 段階アルゴリズム
              </h3>
            </div>

            {/* 3ステップ視覚ミニ図解 */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                  Step 1
                </div>
                <div className="mt-0.5 text-xs font-semibold text-slate-100">
                  猶予期間（Grace）
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  開始 {GRACE_PERIOD_SECONDS} 秒・再開 {unsnoozeGraceSeconds}{" "}
                  秒はスコア加算しない
                </p>
              </div>
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/8 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-400">
                  Step 2
                </div>
                <div className="mt-0.5 text-xs font-semibold text-slate-100">
                  リーキーバケット
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  操作で +1 / 無操作で −2。単発操作を吸収し連続作業だけ検知
                </p>
              </div>
              <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/8 p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-400">
                  Step 3
                </div>
                <div className="mt-0.5 text-xs font-semibold text-slate-100">
                  高速自動再開
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  {AUTO_PAUSE_POLL_INTERVAL_MS}ms 監視で {autoResumeSeconds}{" "}
                  秒無操作なら即再開
                </p>
              </div>
            </div>

            {/* Step 1 */}
            <div className="space-y-2 rounded-xl border border-slate-800/90 bg-slate-950/40 p-4">
              <h4 className="text-xs font-semibold text-emerald-300">
                Step 1：猶予期間（Grace Period）
              </h4>
              <p className="text-slate-300/90">
                休憩が始まって最初の{" "}
                <strong className="tabular-nums text-slate-100">
                  {GRACE_PERIOD_SECONDS} 秒間
                </strong>
                は、作業終了直後のファイル保存やウィンドウ切替の余韻を誤検知しないため、一切スコアを加算しません。また「一時解除」から「検知を再開する」を押した直後も{" "}
                <strong className="tabular-nums text-slate-100">
                  {unsnoozeGraceSeconds} 秒間
                </strong>
                の再猶予を設け、ボタンを押したクリック操作自体が反応しないようにしています。
              </p>
            </div>

            {/* Step 2 */}
            <div className="space-y-3 rounded-xl border border-slate-800/90 bg-slate-950/40 p-4">
              <h4 className="text-xs font-semibold text-amber-300">
                Step 2：リーキーバケット方式（穴あきバケツの漸化式）
              </h4>

              <p className="text-slate-300/90">
                通常監視中は{" "}
                <strong className="tabular-nums text-slate-100">
                  {NORMAL_POLL_INTERVAL_MS} ms（1 秒）
                </strong>
                ごとに操作スコア S<sub className="text-[10px]">t</sub>{" "}
                を次の漸化式で更新します。バケツの底に「2 倍の速さで抜ける穴」が空いているイメージです。
              </p>

              {/* バケツのミニ図解 + 漸化式 */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/90 p-3 font-mono text-xs sm:col-span-7">
                  <div className="flex flex-wrap items-baseline justify-between gap-1 border-b border-slate-800/80 pb-2">
                    <span className="text-[11px] font-sans text-amber-300">
                      操作あり（idle_ms &lt; {ACTIVE_IDLE_THRESHOLD_MS} ms）
                    </span>
                    <span className="text-amber-100">
                      S<sub className="text-[10px]">t</sub> = min( S
                      <sub className="text-[10px]">max</sub>, S
                      <sub className="text-[10px]">t−1</sub> + 1 )
                    </span>
                  </div>
                  <div className="flex flex-wrap items-baseline justify-between gap-1 pt-0.5">
                    <span className="text-[11px] font-sans text-emerald-300">
                      操作なし（idle_ms ≥ {ACTIVE_IDLE_THRESHOLD_MS} ms）
                    </span>
                    <span className="text-emerald-100">
                      S<sub className="text-[10px]">t</sub> = max( 0, S
                      <sub className="text-[10px]">t−1</sub> − 2 )
                    </span>
                  </div>
                </div>

                {/* 穴あきバケツの視覚ミニ図 */}
                <div className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-[11px] sm:col-span-5">
                  <div className="flex items-center justify-between text-amber-300">
                    <span>操作あり</span>
                    <span className="font-mono font-semibold">+1 / 秒</span>
                  </div>
                  <div className="my-1.5 flex items-center gap-2">
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                      <div className="h-full w-3/5 rounded-full bg-gradient-to-r from-amber-500 to-amber-300" />
                    </div>
                    <span className="font-mono text-[10px] text-slate-400">
                      上限 S<sub className="text-[9px]">max</sub>
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-emerald-300">
                    <span>手を離す（底の穴）</span>
                    <span className="font-mono font-semibold">−2 / 秒</span>
                  </div>
                </div>
              </div>

              <p className="text-slate-300/90">
                増える速度（<code className="text-amber-200">+1</code>
                ）より減る速度（<code className="text-emerald-200">−2</code>
                ）を 2 倍にしているため、うっかりマウスに触れた程度のノイズは即座に 0
                へ戻り、継続してPCを操作しているときだけ確実に上限 S
                <sub className="text-[10px]">max</sub>{" "}
                に到達します。到達前でもスコアが 1 以上になるとタイマー画面にアンバー色の
                <strong className="text-amber-200">「予兆ゲージ」</strong>
                が出るため、止まる前に手を離すことができます。
              </p>

              {/* 具体例シミュレーション表 */}
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-800 bg-slate-900/90 text-slate-400">
                      <th className="px-3 py-2 font-medium">操作パターン</th>
                      <th className="px-3 py-2 font-medium">
                        スコアの推移 S<sub className="text-[9px]">t</sub>（標準
                        S<sub className="text-[9px]">max</sub> ={" "}
                        {BREAK_GUARD_THRESHOLDS.normal}）
                      </th>
                      <th className="px-3 py-2 font-medium">判定結果</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 bg-slate-950/60">
                    <tr>
                      <td className="px-3 py-2 font-medium text-slate-200">
                        うっかりマウスに 1 秒触れた
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-300">
                        0 → 1 → 0
                      </td>
                      <td className="px-3 py-2 text-emerald-300">
                        すぐ消える（検知なし）
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-medium text-slate-200">
                        音楽の曲を変えた（2 秒間）
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-300">
                        0 → 1 → 2 → 0
                      </td>
                      <td className="px-3 py-2 text-emerald-300">
                        −2 で即ゼロ（検知なし）
                      </td>
                    </tr>
                    <tr>
                      <td className="px-3 py-2 font-medium text-slate-200">
                        休憩を無視して作業を続行
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-amber-200">
                        0 → 1 → 2 → … → {BREAK_GUARD_THRESHOLDS.normal} (= S
                        <sub className="text-[9px]">max</sub>)
                      </td>
                      <td className="px-3 py-2 font-semibold text-amber-300">
                        約 10 秒で確実に検知
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* 感度ごとの閾値一覧 */}
              <div className="grid grid-cols-3 gap-2 pt-0.5 text-center">
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2">
                  <div className="text-[11px] text-slate-400">高感度</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-amber-200">
                    S<sub className="text-[10px]">max</sub> ={" "}
                    {BREAK_GUARD_THRESHOLDS.high}
                  </div>
                  <div className="text-[10px] text-slate-500">約 6 秒で検知</div>
                </div>
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/8 px-2.5 py-2">
                  <div className="text-[11px] text-amber-200">標準（既定）</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-amber-100">
                    S<sub className="text-[10px]">max</sub> ={" "}
                    {BREAK_GUARD_THRESHOLDS.normal}
                  </div>
                  <div className="text-[10px] text-amber-300/75">
                    約 10 秒で検知
                  </div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2">
                  <div className="text-[11px] text-slate-400">低感度</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-amber-200">
                    S<sub className="text-[10px]">max</sub> ={" "}
                    {BREAK_GUARD_THRESHOLDS.low}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    約 16 秒で検知
                  </div>
                </div>
              </div>
            </div>

            {/* Step 3 */}
            <div className="space-y-2.5 rounded-xl border border-slate-800/90 bg-slate-950/40 p-4">
              <h4 className="text-xs font-semibold text-indigo-300">
                Step 3：厳格モードの自動再開と手動停止との違い
              </h4>

              <div className="rounded-lg border border-slate-800 bg-slate-950/80 px-3.5 py-2.5 font-mono text-xs text-indigo-200">
                idle_ms ≥ {AUTO_RESUME_IDLE_THRESHOLD_MS} ms &nbsp;⇒&nbsp; S
                <sub className="text-[10px]">t</sub> ← 0 かつ タイマー自動再開
              </div>

              <ul className="list-disc space-y-1.5 pl-4 text-slate-300/90">
                <li>
                  厳格モードで自動一時停止している間は、監視間隔を{" "}
                  <strong className="tabular-nums text-slate-100">
                    {AUTO_PAUSE_POLL_INTERVAL_MS} ms（毎秒 4 回）
                  </strong>
                  へ自動高速化します。連続無操作が {autoResumeSeconds}{" "}
                  秒に達した瞬間にスコアを 0 へリセットし、体感ラグなしで休憩カウントダウンを再開します。
                </li>
                <li>
                  再開までの残り時間{" "}
                  <code className="text-slate-200">
                    max(0, {AUTO_RESUME_IDLE_THRESHOLD_MS} − idle_ms)
                  </code>{" "}
                  をリアルタイムで表示するため、途中でマウスがわずかに動いて{" "}
                  <code className="text-slate-200">idle_ms = 0</code>{" "}
                  に戻り、カウントが {autoResumeSeconds}{" "}
                  秒からやり直されたことも一目で分かります。
                </li>
                <li>
                  ユーザー自身が「一時停止」ボタンを押した
                  <strong className="text-slate-100">手動一時停止</strong>
                  は内部で別フラグ（
                  <code className="text-slate-200">
                    pausedByBreakGuard = false
                  </code>
                  ）として分離され、監視ループ自体も完全停止します。そのため手動で止めたタイマーが放置によって勝手に再開することはありません。
                </li>
              </ul>
            </div>
          </section>
        </div>

        {/* 固定フッター */}
        <div className="flex shrink-0 items-center justify-end border-t border-slate-800/90 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-slate-800 px-5 py-2 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-700"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}
