const pool = require("../config/db");

// priceType: "retail" | "wholesale" | "manual" - which price was charged.
// unitPrice is the price that was charged and never changes afterwards.
const createWaslItem = async (
    waslId,
    productId,
    unitId,
    productName,
    unitName,
    quantity,
    unitPrice,
    subtotal,
    priceType,
    client
) => {
    const result = await client.query(
        `INSERT INTO wasl_items
        (
            wasl_id,
            product_id,
            unit_id,
            product_name,
            unit_name,
            quantity,
            unit_price,
            subtotal,
            price_type
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *`,
        [
            waslId,
            productId,
            unitId,
            productName,
            unitName,
            quantity,
            unitPrice,
            subtotal,
            priceType
        ]
    );

    return result.rows[0];
};

const getItemsByWaslId = async (waslId) => {
    const result = await pool.query(
        `SELECT *
         FROM wasl_items
         WHERE wasl_id = $1
         ORDER BY wasl_item_id ASC`,
        [waslId]
    );

    return result.rows;
};

// Best-sellers of ONE currency. Returned quantities and their value are taken
// off, so returns do not inflate them.
const getTopSellingProducts = async (currency) => {
    const result = await pool.query(
        `SELECT
            i.product_name,
            i.unit_name,
            SUM(i.quantity - i.returned_quantity) AS total_quantity,
            SUM(
                i.subtotal - CASE
                    WHEN i.returned_quantity = i.quantity THEN i.subtotal
                    ELSE ROUND(i.unit_price * i.returned_quantity, 2)
                END
            ) AS revenue_amount
         FROM wasl_items i
         JOIN wasls w
            ON w.wasl_id = i.wasl_id
         WHERE w.currency = $1
         GROUP BY
            i.product_name,
            i.unit_name
         HAVING SUM(i.quantity - i.returned_quantity) > 0
         ORDER BY total_quantity DESC`,
        [currency]
    );

    return result.rows;
};

module.exports = {
    createWaslItem,
    getItemsByWaslId,
    getTopSellingProducts
};
