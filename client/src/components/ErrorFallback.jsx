// What the user sees instead of a white page when something goes wrong
function ErrorFallback({ error, onRetry }) {
    return (
        <div className="mx-auto my-10 max-w-xl rounded-3xl border border-danger bg-surface p-6 shadow-card">
            <h2 className="font-display text-xl font-extrabold text-danger">
                هەڵەیەک ڕوویدا لەم لاپەڕەیەدا
            </h2>

            <p className="mt-2 leading-7 text-muted">
                زۆرجار هۆکارەکەی ئەوەیە کە سێرڤەر یان داتابەیس هێشتا نوێ نەکراوەتەوە.
                ئەمانە بکە:
            </p>

            <ol className="mt-3 list-decimal space-y-1 ps-6 leading-7 text-ink">
                <li>سێرڤەرەکە بوەستێنە (Ctrl+C لە تێرمیناڵی backend).</li>
                <li>
                    لە فۆڵدەری backend ئەمە بنووسە:{" "}
                    <code dir="ltr" className="rounded bg-surface-2 px-1.5 py-0.5">
                        npm run db:migrate
                    </code>
                </li>
                <li>
                    سێرڤەر دووبارە دەستپێبکەرەوە (
                    <code dir="ltr" className="rounded bg-surface-2 px-1.5 py-0.5">
                        npm run dev
                    </code>
                    ) و لاپەڕەکە بە Ctrl+F5 نوێ بکەرەوە.
                </li>
            </ol>

            {error && (
                <pre
                    dir="ltr"
                    className="mt-4 max-h-40 overflow-auto rounded-xl bg-surface-2 p-3 text-start text-xs text-ink"
                >
                    {String(error.message || error)}
                </pre>
            )}

            <div className="mt-5 flex gap-3">
                {onRetry && (
                    <button
                        onClick={onRetry}
                        className="flex-1 rounded-xl bg-brand px-4 py-3 font-bold text-brand-ink hover:opacity-90"
                    >
                        دووبارە هەوڵبدەرەوە
                    </button>
                )}

                <button
                    onClick={() => window.location.reload()}
                    className="flex-1 rounded-xl border border-line px-4 py-3 font-semibold text-ink hover:bg-surface-2"
                >
                    نوێکردنەوەی لاپەڕە
                </button>
            </div>
        </div>
    );
}

export default ErrorFallback;
