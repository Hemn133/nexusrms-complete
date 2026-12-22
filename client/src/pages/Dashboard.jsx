import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { API_URL } from "../config";
import BarChart from "../components/BarChart";
import EmptyState from "../components/EmptyState";
import Icon from "../components/Icon";
import PageHeader from "../components/PageHeader";
import Segmented from "../components/Segmented";
import { fetchJson } from "../utils/api";
import { CURRENCIES, CURRENCY_NAME, CURRENCY_SYMBOL } from "../utils/currency";
import {
    formatDateLong,
    formatMoney,
    formatNumber,
    formatTime,
    getDayKey,
    getDayLabel,
    getLastDayKeys,
    localizeDigits
} from "../utils/format";

const currencyOptions = CURRENCIES.map((currency) => ({
    value: currency,
    label: `${CURRENCY_NAME[currency]} (${CURRENCY_SYMBOL[currency]})`
}));

// What is shown for every piece of data:
//   null  = still loading   -> "…"
//   false = could not load  -> "—"
//   data  = the answer of the server
// Every figure is kept PER currency: dollars and dinar are never added together.

// The display only uses an answer when it has the right shape, so a strange
// answer from the server can never crash the page.
const isFigures = (value) =>
    value !== null &&
    typeof value === "object" &&
    value.net_amount !== undefined &&
    value.total_wasls !== undefined;

const figuresOf = (map, currency) =>
    map && isFigures(map[currency]) ? map[currency] : null;

const daysOf = (map, currency) =>
    map && Array.isArray(map[currency]) ? map[currency] : null;

const show = (state, ready, render) =>
    state === null ? "…" : ready ? render() : "—";

export function DashboardView({
    today,
    summary,
    days,
    debts,
    recentWasls,
    topProducts,
    chartCurrency,
    onChartCurrencyChange,
    loadError
}) {
    // Last 7 days of net sales for the chosen currency (days without sales are 0)
    const chartDays = daysOf(days, chartCurrency);

    const chartData = getLastDayKeys(7).map((dayKey) => {
        const day = (chartDays || []).find((item) => item.wasl_date === dayKey);
        const value = day ? Number(day.net_amount) || 0 : 0;

        return {
            key: dayKey,
            label: localizeDigits(dayKey.slice(8)),
            title: `${getDayLabel(dayKey)}: ${formatMoney(value, chartCurrency)}`,
            value: value
        };
    });

    const topList = Array.isArray(topProducts) ? topProducts : null;

    const topQuantity = topList
        ? Math.max(...topList.map((product) => Number(product.total_quantity) || 0), 1)
        : 1;

    // number of wasls (a count, so both currencies can be added)
    const everyTodayFigure = CURRENCIES.every((currency) => figuresOf(today, currency));
    const everySummaryFigure = CURRENCIES.every((currency) => figuresOf(summary, currency));

    const waslsToday = everyTodayFigure
        ? CURRENCIES.reduce((sum, currency) => sum + Number(today[currency].total_wasls), 0)
        : null;

    const debtsReady =
        debts !== null &&
        typeof debts === "object" &&
        debts.outstanding_usd !== undefined &&
        debts.outstanding_iqd !== undefined;

    return (
        <div>
            <PageHeader title="داشبۆرد" />

            {loadError && (
                <div className="mb-6 rounded-2xl border border-danger bg-danger-soft px-5 py-4 text-ink">
                    <p className="font-bold text-danger">
                        نەتوانرا هەموو زانیاریەکان باربکرێن.
                    </p>

                    <p className="mt-1 text-sm leading-6">
                        دڵنیابە سێرڤەر کارایە و داتابەیس نوێکراوەتەوە: لە فۆڵدەری backend
                        بنووسە{" "}
                        <code dir="ltr" className="rounded bg-surface px-1.5 py-0.5">
                            npm run db:migrate
                        </code>{" "}
                        و سێرڤەر دووبارە دەستپێبکەرەوە.
                    </p>
                </div>
            )}

            {/* TODAY: net sales, one drawer for every currency */}
            <section className="lattice relative overflow-hidden rounded-3xl bg-side p-6 text-side-ink sm:p-8">
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <h2 className="font-display text-2xl font-extrabold">
                            فرۆشی ساف ئەمڕۆ
                        </h2>

                        <p className="mt-1 text-side-muted">
                            {formatDateLong()}
                            {waslsToday !== null && (
                                <> · {formatNumber(waslsToday)} وەسڵ</>
                            )}
                        </p>
                    </div>

                    <Link
                        to="/pos"
                        className="flex items-center gap-2 rounded-xl bg-gold px-5 py-3 font-bold text-gold-ink hover:brightness-105"
                    >
                        <Icon name="receipt" className="size-5" />
                        وەسڵی نوێ
                    </Link>
                </div>

                <div className="mt-8 grid grid-cols-2">
                    {CURRENCIES.map((currency, index) => {
                        const figures = figuresOf(today, currency);

                        return (
                            <div
                                key={currency}
                                className={
                                    index === 0
                                        ? "pe-4 sm:pe-8"
                                        : "border-s-2 border-dashed border-white/25 ps-4 sm:ps-8"
                                }
                            >
                                <p className="text-sm text-side-muted">
                                    بە {CURRENCY_NAME[currency]}
                                </p>

                                <p className="mt-1 font-display text-2xl font-extrabold sm:text-4xl">
                                    {show(today, figures, () =>
                                        formatMoney(figures.net_amount, currency)
                                    )}
                                </p>

                                <p className="mt-1 text-sm text-side-muted">
                                    {figures
                                        ? `لەمانە بە قەرز: ${formatMoney(figures.credit_amount, currency)}`
                                        : ""}
                                </p>

                                {figures && Number(figures.returns_amount) > 0 && (
                                    <p className="text-sm text-side-muted">
                                        {`گەڕاندنەوە: ${formatMoney(figures.returns_amount, currency)}`}
                                    </p>
                                )}
                            </div>
                        );
                    })}
                </div>

                <p className="mt-6 text-sm text-side-muted">
                    دینار و دۆلار هەرگیز بە یەکەوە کۆ ناکرێن و ناگۆڕدرێنەوە.
                </p>
            </section>

            {/* OVERVIEW */}
            <dl className="mt-6 grid grid-cols-1 divide-y divide-line rounded-2xl border border-line bg-surface sm:grid-cols-3 sm:divide-y-0">
                <div className="px-6 py-4">
                    <dt className="text-sm text-muted">کۆی هەموو وەسڵەکان</dt>

                    <dd className="mt-0.5 font-display text-xl font-bold text-ink">
                        {show(summary, everySummaryFigure, () =>
                            formatNumber(
                                CURRENCIES.reduce(
                                    (sum, currency) =>
                                        sum + Number(summary[currency].total_wasls),
                                    0
                                )
                            )
                        )}
                    </dd>
                </div>

                <div className="px-6 py-4 sm:border-s sm:border-line">
                    <dt className="text-sm text-muted">
                        قەرزی ماوەی کڕیاران
                        {debtsReady &&
                            ` (${formatNumber(debts.debtors_count)} کڕیار)`}
                    </dt>

                    <dd className="mt-0.5 font-display text-xl font-bold text-ink">
                        {show(debts, debtsReady, () => (
                            <>
                                <span className="block">
                                    {formatMoney(debts.outstanding_usd, "USD")}
                                </span>

                                <span className="block">
                                    {formatMoney(debts.outstanding_iqd, "IQD")}
                                </span>
                            </>
                        ))}
                    </dd>
                </div>

                <div className="px-6 py-4 sm:border-s sm:border-line">
                    <dt className="text-sm text-muted">پارەی نەقدی ساف ئەمڕۆ</dt>

                    <dd className="mt-0.5 font-display text-xl font-bold text-ink">
                        {show(today, everyTodayFigure, () =>
                            CURRENCIES.map((currency) => (
                                <span key={currency} className="block">
                                    {formatMoney(today[currency].cash_amount, currency)}
                                </span>
                            ))
                        )}
                    </dd>
                </div>
            </dl>

            <div className="mt-8 grid gap-8 lg:grid-cols-3">
                {/* CHART */}
                <section className="lg:col-span-2">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                        <h2 className="font-display text-xl font-bold text-ink">
                            فرۆشتنی ساف لە 7 ڕۆژی ڕابردوو
                        </h2>

                        <Segmented
                            options={currencyOptions}
                            value={chartCurrency}
                            onChange={onChartCurrencyChange}
                            label="دراوی ڕاپۆرت"
                        />
                    </div>

                    <div className="rounded-2xl border border-line bg-surface p-5">
                        {days === null ? (
                            <div className="h-56 animate-pulse rounded-xl bg-surface-2" />
                        ) : chartDays === null ? (
                            <EmptyState title="نەتوانرا باربکرێت" />
                        ) : (
                            <BarChart
                                data={chartData}
                                highlightKey={getDayKey()}
                            />
                        )}
                    </div>
                </section>

                {/* TOP PRODUCTS (of the chosen currency) */}
                <section>
                    <h2 className="mb-4 font-display text-xl font-bold text-ink">
                        زۆرترین فرۆشراو ({CURRENCY_SYMBOL[chartCurrency]})
                    </h2>

                    <div className="rounded-2xl border border-line bg-surface">
                        {topProducts === null ? (
                            <div className="h-56 animate-pulse rounded-2xl bg-surface-2" />
                        ) : topList === null ? (
                            <EmptyState title="نەتوانرا باربکرێت" />
                        ) : topList.length === 0 ? (
                            <EmptyState title="هێشتا فرۆشتن نییە" />
                        ) : (
                            <ol className="divide-y divide-line">
                                {topList.map((product) => (
                                    <li
                                        key={`${product.product_name}-${product.unit_name}`}
                                        className="px-5 py-3.5"
                                    >
                                        <div className="flex items-baseline justify-between gap-3">
                                            <span className="truncate font-semibold text-ink">
                                                {product.product_name}
                                            </span>

                                            <span className="shrink-0 text-sm text-muted">
                                                {formatNumber(product.total_quantity, 3)}{" "}
                                                {product.unit_name}
                                            </span>
                                        </div>

                                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
                                            <div
                                                className="h-full rounded-full bg-gold"
                                                style={{
                                                    width: `${((Number(product.total_quantity) || 0) / topQuantity) * 100}%`
                                                }}
                                            />
                                        </div>
                                    </li>
                                ))}
                            </ol>
                        )}
                    </div>
                </section>
            </div>

            {/* RECENT WASLS */}
            <section className="mt-8">
                <div className="mb-4 flex items-center justify-between">
                    <h2 className="font-display text-xl font-bold text-ink">
                        دوایین وەسڵەکان
                    </h2>

                    <Link
                        to="/wasls"
                        className="text-sm font-semibold text-brand hover:underline"
                    >
                        هەموویان ببینە
                    </Link>
                </div>

                <div className="overflow-hidden rounded-2xl border border-line bg-surface">
                    {recentWasls === null ? (
                        <div className="h-40 animate-pulse bg-surface-2" />
                    ) : !Array.isArray(recentWasls) ? (
                        <EmptyState title="نەتوانرا باربکرێت" />
                    ) : recentWasls.length === 0 ? (
                        <EmptyState
                            title="هێشتا هیچ وەسڵێک دروست نەکراوە"
                            description="یەکەم وەسڵ لە بەشی «وەسڵی نوێ» دروستبکە."
                        />
                    ) : (
                        <ul className="divide-y divide-line">
                            {recentWasls.map((wasl) => (
                                <li
                                    key={wasl.wasl_id}
                                    className="flex items-center gap-4 p-4"
                                >
                                    <span className="grid h-11 min-w-14 place-items-center rounded-xl bg-brand-soft px-2 font-display font-extrabold text-brand">
                                        {localizeDigits(
                                            String(wasl.wasl_id).padStart(4, "0")
                                        )}
                                    </span>

                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate font-semibold text-ink">
                                            {wasl.customer_name || "بێ ناوی کڕیار"}
                                            {wasl.sale_type === "credit" && (
                                                <span className="ms-2 rounded-full bg-gold px-2 py-0.5 align-middle text-xs font-bold text-gold-ink">
                                                    قەرز
                                                </span>
                                            )}
                                        </span>

                                        <span className="block text-sm text-muted">
                                            {getDayLabel(getDayKey(wasl.created_at))}{" "}
                                            · {formatTime(wasl.created_at)}
                                        </span>
                                    </span>

                                    <span className="font-display font-bold text-ink">
                                        {formatMoney(wasl.total, wasl.currency)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </section>
        </div>
    );
}

// Loads the data (and remembers what failed), the display is DashboardView
function Dashboard() {
    const [today, setToday] = useState(null);
    const [summary, setSummary] = useState(null);
    const [days, setDays] = useState(null);
    const [debts, setDebts] = useState(null);
    const [recentWasls, setRecentWasls] = useState(null);

    const [chartCurrency, setChartCurrency] = useState("USD");
    const [topProducts, setTopProducts] = useState(null);

    useEffect(() => {
        // the same report for every currency: { USD: ..., IQD: ... }
        const perCurrency = async (path) => {
            const results = await Promise.all(
                CURRENCIES.map((currency) =>
                    fetchJson(`${API_URL}${path}?currency=${currency}`)
                )
            );

            return Object.fromEntries(
                CURRENCIES.map((currency, index) => [currency, results[index]])
            );
        };

        // false = this part could not be loaded
        const load = (promise, setter) => {
            promise.then(setter).catch((error) => {
                console.error("Dashboard:", error);

                setter(false);
            });
        };

        load(perCurrency("/wasls/reports/today"), setToday);
        load(perCurrency("/wasls/reports/summary"), setSummary);
        load(perCurrency("/wasls/reports/by-date"), setDays);
        load(fetchJson(`${API_URL}/customers/summary`), setDebts);
        load(fetchJson(`${API_URL}/wasls?limit=6`), setRecentWasls);
    }, []);

    // best-sellers of the currency that is chosen for the chart
    useEffect(() => {
        let ignore = false;

        fetchJson(`${API_URL}/wasls/reports/top-products?currency=${chartCurrency}`)
            .then((data) => {
                if (!ignore) {
                    setTopProducts(Array.isArray(data) ? data.slice(0, 5) : false);
                }
            })
            .catch((error) => {
                console.error("Dashboard top products:", error);

                if (!ignore) {
                    setTopProducts(false);
                }
            });

        return () => {
            ignore = true;
        };
    }, [chartCurrency]);

    const loadError = [today, summary, days, debts, recentWasls, topProducts].some(
        (value) => value === false
    );

    return (
        <DashboardView
            today={today}
            summary={summary}
            days={days}
            debts={debts}
            recentWasls={recentWasls}
            topProducts={topProducts}
            chartCurrency={chartCurrency}
            onChartCurrencyChange={setChartCurrency}
            loadError={loadError}
        />
    );
}

export default Dashboard;
