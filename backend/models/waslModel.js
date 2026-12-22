const pool = require("../config/db");
const { RETURN_STATUS_SQL } = require("./waslReturnModel");

const createWasl = async (
    customerName,
    customerId,
    saleType,
    currency,
    subtotal,
    discount,
    total,
    client
) => {
    const result = await client.query(
        `INSERT INTO wasls
        (
            customer_name,
            customer_id,
            sale_type,
            currency,
            subtotal,
            discount,
            total
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING *`,
        [
            customerName,
            customerId,
            saleType,
            currency,
            subtotal,
            discount,
            total
        ]
    );

    return result.rows[0];
};

// return_status: none | partial | full (from the real returned quantities)
const getAllWasls = async (limit) => {
    const result = await pool.query(
        `SELECT
            w.*,
            ${RETURN_STATUS_SQL} AS return_status,
            (
                SELECT COUNT(*)
                FROM wasl_items i
                WHERE i.wasl_id = w.wasl_id
            ) AS item_count
         FROM wasls w
         ORDER BY w.wasl_id DESC
         LIMIT $1`,
        [limit]
    );

    return result.rows;
};

const getWaslById = async (waslId) => {
    const result = await pool.query(
        `SELECT
            w.*,
            ${RETURN_STATUS_SQL} AS return_status
         FROM wasls w
         WHERE w.wasl_id = $1`,
        [waslId]
    );

    return result.rows[0];
};

// Locks the wasl while it is being deleted or returned
const getWaslForUpdate = async (waslId, client) => {
    const result = await client.query(
        `SELECT *
         FROM wasls
         WHERE wasl_id = $1
         FOR UPDATE`,
        [waslId]
    );

    return result.rows[0];
};

const deleteWasl = async (waslId, client) => {
    const result = await client.query(
        `DELETE FROM wasls
         WHERE wasl_id = $1
         RETURNING *`,
        [waslId]
    );

    return result.rows[0];
};

// ---------------------------------------------------------------------
// Reports. Every report is for ONE currency ($1): IQD and USD are never
// added together. All amounts are in that currency.
//   total_amount    = all wasls (cash + credit)    credit_amount = the part sold on credit
//   returns_amount  = value of returned goods       refunds_amount = cash paid back for returns
//   net_amount      = total - returns               (net sales)
//   payments_amount = installments received from customers
//   cash_amount     = cash sales + installments - refunds   (net cash received)
// ---------------------------------------------------------------------
const getWaslSummary = async (currency) => {
    const result = await pool.query(
        `WITH s AS (
             SELECT
                 COUNT(*) AS total_wasls,
                 COALESCE(SUM(total), 0) AS total_amount,
                 COALESCE(SUM(total) FILTER (WHERE sale_type = 'credit'), 0) AS credit_amount
             FROM wasls
             WHERE currency = $1
         ),
         p AS (
             SELECT COALESCE(SUM(amount), 0) AS payments_amount
             FROM customer_payments
             WHERE currency = $1
         ),
         r AS (
             SELECT
                 COALESCE(SUM(x.net_amount), 0) AS returns_amount,
                 COALESCE(SUM(x.refund_amount), 0) AS refunds_amount
             FROM wasl_returns x
             JOIN wasls w
                 ON w.wasl_id = x.wasl_id
             WHERE w.currency = $1
         )
         SELECT
             s.total_wasls,
             s.total_amount,
             s.credit_amount,
             p.payments_amount,
             r.returns_amount,
             r.refunds_amount,
             s.total_amount - r.returns_amount AS net_amount,
             (s.total_amount - s.credit_amount) + p.payments_amount - r.refunds_amount AS cash_amount
         FROM s, p, r`,
        [currency]
    );

    return result.rows[0];
};

const getTodayWasls = async (currency) => {
    const result = await pool.query(
        `WITH today AS (
             SELECT (NOW() AT TIME ZONE 'Asia/Baghdad')::date AS day
         ),
         s AS (
             SELECT
                 COUNT(*) AS total_wasls,
                 COALESCE(SUM(w.total), 0) AS total_amount,
                 COALESCE(SUM(w.total) FILTER (WHERE w.sale_type = 'credit'), 0) AS credit_amount
             FROM wasls w, today
             WHERE w.currency = $1
               AND (w.created_at AT TIME ZONE 'Asia/Baghdad')::date = today.day
         ),
         p AS (
             SELECT COALESCE(SUM(c.amount), 0) AS payments_amount
             FROM customer_payments c, today
             WHERE c.currency = $1
               AND c.paid_on = today.day
         ),
         r AS (
             SELECT
                 COALESCE(SUM(x.net_amount), 0) AS returns_amount,
                 COALESCE(SUM(x.refund_amount), 0) AS refunds_amount
             FROM wasl_returns x
             JOIN wasls w
                 ON w.wasl_id = x.wasl_id
             CROSS JOIN today
             WHERE w.currency = $1
               AND (x.created_at AT TIME ZONE 'Asia/Baghdad')::date = today.day
         )
         SELECT
             s.total_wasls,
             s.total_amount,
             s.credit_amount,
             p.payments_amount,
             r.returns_amount,
             r.refunds_amount,
             s.total_amount - r.returns_amount AS net_amount,
             (s.total_amount - s.credit_amount) + p.payments_amount - r.refunds_amount AS cash_amount
         FROM s, p, r`,
        [currency]
    );

    return result.rows[0];
};

// One row per day that has wasls, payments or returns (days in Iraq time)
const getWaslsByDate = async (currency) => {
    const result = await pool.query(
        `WITH sales AS (
             SELECT
                 TO_CHAR(created_at AT TIME ZONE 'Asia/Baghdad', 'YYYY-MM-DD') AS day,
                 COUNT(*) AS total_wasls,
                 SUM(total) AS total_amount,
                 COALESCE(SUM(total) FILTER (WHERE sale_type = 'credit'), 0) AS credit_amount
             FROM wasls
             WHERE currency = $1
             GROUP BY 1
         ),
         paid AS (
             SELECT
                 TO_CHAR(paid_on, 'YYYY-MM-DD') AS day,
                 SUM(amount) AS payments_amount
             FROM customer_payments
             WHERE currency = $1
             GROUP BY 1
         ),
         returned AS (
             SELECT
                 TO_CHAR(x.created_at AT TIME ZONE 'Asia/Baghdad', 'YYYY-MM-DD') AS day,
                 SUM(x.net_amount) AS returns_amount,
                 SUM(x.refund_amount) AS refunds_amount
             FROM wasl_returns x
             JOIN wasls w
                 ON w.wasl_id = x.wasl_id
             WHERE w.currency = $1
             GROUP BY 1
         ),
         days AS (
             SELECT day FROM sales
             UNION
             SELECT day FROM paid
             UNION
             SELECT day FROM returned
         )
         SELECT
             d.day AS wasl_date,
             COALESCE(s.total_wasls, 0) AS total_wasls,
             COALESCE(s.total_amount, 0) AS total_amount,
             COALESCE(s.credit_amount, 0) AS credit_amount,
             COALESCE(p.payments_amount, 0) AS payments_amount,
             COALESCE(r.returns_amount, 0) AS returns_amount,
             COALESCE(r.refunds_amount, 0) AS refunds_amount,
             COALESCE(s.total_amount, 0) - COALESCE(r.returns_amount, 0) AS net_amount,
             (COALESCE(s.total_amount, 0) - COALESCE(s.credit_amount, 0))
                 + COALESCE(p.payments_amount, 0)
                 - COALESCE(r.refunds_amount, 0) AS cash_amount
         FROM days d
         LEFT JOIN sales s ON s.day = d.day
         LEFT JOIN paid p ON p.day = d.day
         LEFT JOIN returned r ON r.day = d.day
         ORDER BY d.day ASC`,
        [currency]
    );

    return result.rows;
};

module.exports = {
    createWasl,
    getAllWasls,
    getWaslById,
    getWaslForUpdate,
    deleteWasl,
    getWaslSummary,
    getTodayWasls,
    getWaslsByDate
};
