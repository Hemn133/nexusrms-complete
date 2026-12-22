import { useEffect, useState } from "react";
import { API_URL } from "../config";
import { fetchJson } from "../utils/api";
import BarChart from "../components/BarChart";
import EmptyState from "../components/EmptyState";
import PageHeader from "../components/PageHeader";
import Segmented from "../components/Segmented";
import {
    CURRENCIES,
    CURRENCY_NAME,
    CURRENCY_SYMBOL,
    fromMinor,
    toMinor
} from "../utils/currency";
import {
    formatMoney,
    formatNumber,
    getDayKey,
    getDayLabel,
    getLastDayKeys,
    localizeDigits
} from "../utils/format";

const rangeOptions = [7, 30, 90].map((days) => ({
    value: days,
    label: `${localizeDigits(days)} ڕۆژ`
}));

const currencyOptions = CURRENCIES.map((currency) => ({
    value: currency,
    label: `${CURRENCY_NAME[currency]} (${CURRENCY_SYMBOL[currency]})`
}));

// A report is for ONE currency at a time (dollars and dinar are never added).
function Reports() {
    const [currency, setCurrency] = useState("USD");
    const [range, setRange] = useState(7);

    const [days, setDays] = useState(null);
    const [topProducts, setTopProducts] = useState(null);

    // true when the server answered with an error (for example the database
    // was not migrated yet): a message is shown instead of wrong zeros
    const [loadError, setLoadError] = useState(false);

    // read again when the currency changes
    useEffect(() => {
        let ignore = false;

        const load = (path, setter) => {
            fetchJson(`${API_URL}${path}?currency=${currency}`)
                .then((data) => {
                    if (ignore) {
                        return;
                    }

                    if (Array.isArray(data)) {
                        setter(data);
                    } else {
                        setter([]);
                        setLoadError(true);
                    }
                })
                .catch((error) => {
                    console.error(`Error fetching ${path}:`, error);

                    if (!ignore) {
                        setter([]);
                        setLoadError(true);
                    }
                });
        };

        load("/wasls/reports/by-date", setDays);
        load("/wasls/reports/top-products", setTopProducts);

        return () => {
            ignore = true;
        };
    }, [currency]);

    const handleCurrencyChange = (value) => {
        setDays(null);
        setTopProducts(null);
        setLoadError(false);
        setCurrency(value);
    };

    const money = (amount) => formatMoney(amount, currency);

    // The days of the chosen range (days without activity are 0)
    const dayKeys = getLastDayKeys(range);

    const rangeDays = dayKeys.map((dayKey) => {
        const day = (days || []).find((item) => item.wasl_date === dayKey);

        return {
            dayKey: dayKey,
            total_wasls: day ? day.total_wasls : 0,
            total_amount: day ? day.total_amount : 0,
            credit_amount: day ? day.credit_amount : 0,
            payments_amount: day ? day.payments_amount : 0,
            returns_amount: day ? day.returns_amount : 0,
            net_amount: day ? day.net_amount : 0,
            cash_amount: day ? day.cash_amount : 0
        };
    });

    // Money is added in minor units so there are no rounding errors
    const sumMinor = (field) =>
        rangeDays.reduce((sum, day) => sum + toMinor(day[field], currency), 0);

    const totals = {
        wasls: rangeDays.reduce((sum, day) => sum + day.total_wasls, 0),
        sales: sumMinor("total_amount"),
        credit: sumMinor("credit_amount"),
        payments: sumMinor("payments_amount"),
        returns: sumMinor("returns_amount"),
        net: sumMinor("net_amount"),
        cash: sumMinor("cash_amount")
    };

    // With many days only some labels are shown, so they do not overlap
    const labelEvery = range <= 7 ? 1 : range <= 30 ? 5 : 10;

    const chartData = rangeDays.map((day, index) => ({
        key: day.dayKey,
        label:
            index % labelEvery === 0 || index === rangeDays.length - 1
                ? localizeDigits(day.dayKey.slice(8))
                : "",
        title: `${getDayLabel(day.dayKey)}: ${money(day.net_amount)}`,
        value: day.net_amount
    }));

    // Table: only days with sales, payments or returns, newest first
    const activeDays = rangeDays
        .filter(
            (day) =>
                day.total_wasls > 0 ||
                day.payments_amount > 0 ||
                day.returns_amount > 0
        )
        .reverse();

    const topQuantity = topProducts
        ? Math.max(...topProducts.map((product) => product.total_quantity), 1)
        : 1;

    const statCards = [
        { title: "ژمارەی وەسڵ", value: formatNumber(totals.wasls) },
        { title: "کۆی فرۆشتن", value: money(fromMinor(totals.sales, currency)) },
        { title: "گەڕاندنەوەی کاڵا", value: money(fromMinor(totals.returns, currency)) },
        { title: "فرۆشتنی ساف", value: money(fromMinor(totals.net, currency)) },
        { title: "لەمانە بە قەرز", value: money(fromMinor(totals.credit, currency)) },
        {
            title: "پارەی وەرگیراو لە کڕیاران",
            value: money(fromMinor(totals.payments, currency))
        },
        { title: "پارەی نەقدی ساف", value: money(fromMinor(totals.cash, currency)) }
    ];

    return (
        <div>
            <PageHeader
                title="ڕاپۆرتەکان"
                subtitle="فرۆشتنی ساف (دوای گەڕاندنەوە)، قەرز، پارە وەرگرتن و پارەی نەقد، بۆ هەر دراوێک بە جیا."
            >
                <div className="flex flex-wrap items-center gap-3">
                    <Segmented
                        options={currencyOptions}
                        value={currency}
                        onChange={handleCurrencyChange}
                        label="دراوی ڕاپۆرت"
                    />

                    <Segmented
                        options={rangeOptions}
                        value={range}
                        onChange={setRange}
                        label="ماوە"
                    />
                </div>
            </PageHeader>

            {loadError && (
                <div className="mb-6 rounded-2xl border border-danger bg-danger-soft px-5 py-4 text-ink">
                    <p className="font-bold text-danger">
                        نەتوانرا ڕاپۆرتەکان باربکرێن.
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

            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line lg:grid-cols-4">
                {statCards.map((card) => (
                    <div key={card.title} className="bg-surface px-6 py-4">
                        <dt className="text-sm text-muted">{card.title}</dt>

                        <dd className="mt-0.5 font-display text-2xl font-bold text-ink">
                            {days ? card.value : "…"}
                        </dd>
                    </div>
                ))}
            </dl>

            <section className="mt-8">
                <h2 className="mb-4 font-display text-xl font-bold text-ink">
                    فرۆشتنی ساف بەپێی ڕۆژ
                </h2>

                <div className="rounded-2xl border border-line bg-surface p-5">
                    {days === null ? (
                        <div className="h-56 animate-pulse rounded-xl bg-surface-2" />
                    ) : (
                        <BarChart data={chartData} highlightKey={getDayKey()} />
                    )}
                </div>
            </section>

            <div className="mt-8 grid gap-8 lg:grid-cols-2">
                <section>
                    <h2 className="mb-4 font-display text-xl font-bold text-ink">
                        ڕۆژەکان
                    </h2>

                    <div className="overflow-hidden rounded-2xl border border-line bg-surface">
                        {days === null ? (
                            <div className="h-40 animate-pulse bg-surface-2" />
                        ) : activeDays.length === 0 ? (
                            <EmptyState
                                title="لەم ماوەیەدا هیچ جموجۆڵێک نییە"
                                description="ماوەیەکی درێژتر یان دراوێکی تر هەڵبژێرە."
                            />
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full">
                                    <thead className="bg-surface-2 text-sm text-muted">
                                        <tr>
                                            {[
                                                "ڕۆژ",
                                                "وەسڵ",
                                                "فرۆشتن",
                                                "گەڕاندنەوە",
                                                "ساف",
                                                "بە قەرز",
                                                "وەرگیراو",
                                                "نەقد"
                                            ].map((heading) => (
                                                <th
                                                    key={heading}
                                                    className="px-4 py-3 text-start font-medium"
                                                >
                                                    {heading}
                                                </th>
                                            ))}
                                        </tr>
                                    </thead>

                                    <tbody className="divide-y divide-line">
                                        {activeDays.map((day) => (
                                            <tr key={day.dayKey}>
                                                <td className="px-4 py-3 font-semibold text-ink">
                                                    {getDayLabel(day.dayKey)}
                                                </td>

                                                <td className="px-4 py-3">
                                                    {formatNumber(day.total_wasls)}
                                                </td>

                                                <td className="px-4 py-3">
                                                    {money(day.total_amount)}
                                                </td>

                                                <td className="px-4 py-3">
                                                    {money(day.returns_amount)}
                                                </td>

                                                <td className="px-4 py-3 font-semibold">
                                                    {money(day.net_amount)}
                                                </td>

                                                <td className="px-4 py-3">
                                                    {money(day.credit_amount)}
                                                </td>

                                                <td className="px-4 py-3">
                                                    {money(day.payments_amount)}
                                                </td>

                                                <td className="px-4 py-3">
                                                    {money(day.cash_amount)}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                </section>

                <section>
                    <h2 className="mb-4 font-display text-xl font-bold text-ink">
                        کاڵا زۆرفرۆشەکان
                    </h2>

                    <div className="overflow-hidden rounded-2xl border border-line bg-surface">
                        {topProducts === null ? (
                            <div className="h-40 animate-pulse bg-surface-2" />
                        ) : topProducts.length === 0 ? (
                            <EmptyState title="هێشتا فرۆشتن نییە" />
                        ) : (
                            <ol className="divide-y divide-line">
                                {topProducts.map((product) => (
                                    <li
                                        key={`${product.product_name}-${product.unit_name}`}
                                        className="px-5 py-3.5"
                                    >
                                        <div className="flex items-baseline justify-between gap-3">
                                            <span className="font-semibold text-ink">
                                                {product.product_name}
                                                {product.unit_name && (
                                                    <span className="ms-2 text-sm font-normal text-muted">
                                                        {product.unit_name}
                                                    </span>
                                                )}
                                            </span>

                                            <span className="shrink-0 text-sm font-semibold text-ink">
                                                {formatNumber(product.total_quantity, 3)}
                                            </span>
                                        </div>

                                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
                                            <div
                                                className="h-full rounded-full bg-gold"
                                                style={{
                                                    width: `${(product.total_quantity / topQuantity) * 100}%`
                                                }}
                                            />
                                        </div>

                                        <p className="mt-1.5 text-xs text-muted">
                                            {money(product.revenue_amount)}
                                        </p>
                                    </li>
                                ))}
                            </ol>
                        )}
                    </div>
                </section>
            </div>
        </div>
    );
}

export default Reports;
