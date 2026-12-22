const pool = require("../config/db");
const waslModel = require("../models/waslModel");
const waslItemModel = require("../models/waslItemModel");
const productUnitModel = require("../models/productUnitModel");
const customerModel = require("../models/customerModel");
const waslReturnModel = require("../models/waslReturnModel");
const { getReturnStatus } = require("../utils/returns");
const {
    fromMinor,
    hasValidPrecision,
    isCurrency,
    toMinor
} = require("../utils/currency");
const { getUnitPrice } = require("../utils/pricing");
const { parseAmount } = require("../utils/numbers");

// Small helpers ---------------------------------------------------

// Error with an HTTP status, used for problems the user can fix
const fail = (status, message, code) => {
    const error = new Error(message);
    error.status = status;
    error.code = code;
    return error;
};

const toThousandths = (quantity) => Math.round(Number(quantity) * 1000);

// Reports are for ONE currency: ?currency=USD or ?currency=IQD
const readCurrency = (req, res) => {
    if (!isCurrency(req.query.currency)) {
        res.status(400).json({
            message: "Choose a currency: ?currency=USD or ?currency=IQD."
        });

        return null;
    }

    return req.query.currency;
};

// Check one item of the request. Returns an error message or null.
const validateItem = (item, currency) => {
    if (!item || typeof item !== "object") {
        return "Invalid wasl item.";
    }

    const quantity = parseAmount(item.quantity);

    if (
        quantity === null ||
        Math.round(quantity * 1000) < 1 ||
        quantity > 100000
    ) {
        return "Item quantity must be greater than zero.";
    }

    // Item from the product list
    if (item.unit_id !== undefined && item.unit_id !== null) {
        if (
            !Number.isInteger(Number(item.unit_id)) ||
            Number(item.unit_id) <= 0
        ) {
            return "Invalid unit ID.";
        }

        return null;
    }

    // Manual item (name + price in the currency of the wasl)
    if (typeof item.name !== "string" || !item.name.trim()) {
        return "Manual items need a name.";
    }

    const price = parseAmount(item.price);

    if (
        price === null ||
        price < 0 ||
        price > 100000000000 ||
        !hasValidPrecision(price, currency)
    ) {
        return `Manual items need a valid price in ${currency}.`;
    }

    return null;
};

// Controllers -----------------------------------------------------

const createWasl = async (req, res) => {
    const {
        customer_name,
        customer_id,
        sale_type,
        currency,
        discount,
        items
    } = req.body;

    // A wasl is in exactly one currency. USD and IQD are never mixed.
    if (!isCurrency(currency)) {
        return res.status(400).json({
            message: "Currency must be USD or IQD.",
            code: "INVALID_CURRENCY"
        });
    }

    // Cash (paid now) or credit (added to the debt of a customer)
    const saleType = sale_type === undefined ? "cash" : sale_type;

    if (saleType !== "cash" && saleType !== "credit") {
        return res.status(400).json({
            message: "Sale type must be cash or credit."
        });
    }

    // Check items
    if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
        return res.status(400).json({
            message: "Wasl must contain between 1 and 200 items."
        });
    }

    for (const item of items) {
        const message = validateItem(item, currency);

        if (message) {
            return res.status(400).json({ message });
        }
    }

    // Check discount (in the currency of the wasl)
    const discountAmount =
        discount === undefined || discount === null || discount === ""
            ? 0
            : parseAmount(discount);

    if (
        discountAmount === null ||
        discountAmount < 0 ||
        !hasValidPrecision(discountAmount, currency)
    ) {
        return res.status(400).json({
            message: "Discount must be zero or more."
        });
    }

    // Credit sales need a customer and cannot have a discount
    let customerId = null;

    if (saleType === "credit") {
        customerId = Number(customer_id);

        if (!Number.isInteger(customerId) || customerId <= 0) {
            return res.status(400).json({
                message: "A customer is required for credit sales."
            });
        }

        if (discountAmount !== 0) {
            return res.status(400).json({
                message: "Credit sales cannot have a discount."
            });
        }
    }

    let customerName =
        typeof customer_name === "string" && customer_name.trim()
            ? customer_name.trim().slice(0, 150)
            : null;

    const client = await pool.connect();
    let transactionStarted = false;

    try {
        await client.query("BEGIN");
        transactionStarted = true;

        if (saleType === "credit") {
            const customer = await customerModel.lockCustomer(
                customerId,
                client
            );

            if (!customer) {
                throw fail(404, "Customer not found.");
            }

            // The wasl keeps the name the customer had at the time of the sale
            customerName = customer.name;
        }

        // The whole quantity of every unit in this wasl. The wholesale price is
        // decided on it, even if the same unit was sent in two lines.
        const unitQuantities = new Map();

        for (const item of items) {
            if (item.unit_id !== undefined && item.unit_id !== null) {
                const unitId = Number(item.unit_id);

                unitQuantities.set(
                    unitId,
                    (unitQuantities.get(unitId) || 0) +
                        toThousandths(parseAmount(item.quantity))
                );
            }
        }

        // Lock all the units in the same order (lowest id first), so two sales
        // at the same time can never wait for each other
        const units = new Map();

        for (const unitId of [...unitQuantities.keys()].sort((a, b) => a - b)) {
            const unit = await productUnitModel.getUnitForWasl(unitId, client);

            if (!unit) {
                throw fail(404, `Unit ${unitId} not found.`, "UNIT_NOT_FOUND");
            }

            // Never mix currencies in one wasl
            if (unit.currency !== currency) {
                throw fail(
                    400,
                    `"${unit.product_name}" is priced in ${unit.currency}, but this wasl is in ${currency}.`,
                    "CURRENCY_MISMATCH"
                );
            }

            units.set(unitId, unit);
        }

        // All money is calculated in whole minor units (USD cents / IQD dinar)
        // on the server. Prices always come from the database.
        let subtotalMinor = 0;
        const waslItems = [];
        const doneUnits = new Set();

        for (const item of items) {
            let productId = null;
            let unitId = null;
            let productName;
            let unitName = null;
            let quantity;
            let price;
            let priceType;

            if (item.unit_id !== undefined && item.unit_id !== null) {
                unitId = Number(item.unit_id);

                // a unit sent twice becomes one line with the total quantity
                if (doneUnits.has(unitId)) {
                    continue;
                }

                doneUnits.add(unitId);

                const unit = units.get(unitId);

                quantity = unitQuantities.get(unitId) / 1000;

                // A unit with tracked stock cannot be sold below 0.
                // (stock_quantity NULL = not tracked, nothing to check)
                if (unit.stock_quantity !== null) {
                    if (
                        toThousandths(unit.stock_quantity) <
                        toThousandths(quantity)
                    ) {
                        throw fail(
                            409,
                            `Not enough stock for "${unit.product_name} - ${unit.unit_name}" (available: ${Number(unit.stock_quantity)}).`,
                            "NOT_ENOUGH_STOCK"
                        );
                    }

                    await productUnitModel.decreaseStock(
                        unit.unit_id,
                        quantity,
                        client
                    );
                }

                // Retail or wholesale, decided by the quantity
                const unitPrice = getUnitPrice(unit, quantity);

                productId = unit.product_id;
                productName = unit.product_name;
                unitName = unit.unit_name;
                price = unitPrice.price;
                priceType = unitPrice.type;
            } else {
                quantity = toThousandths(parseAmount(item.quantity)) / 1000;
                productName = item.name.trim().slice(0, 150);
                price = parseAmount(item.price);
                priceType = "manual";
            }

            const priceMinor = toMinor(price, currency);
            const lineMinor = Math.round(priceMinor * quantity);

            subtotalMinor += lineMinor;

            waslItems.push({
                productId,
                unitId,
                productName,
                unitName,
                quantity,
                unitPrice: fromMinor(priceMinor, currency),
                subtotal: fromMinor(lineMinor, currency),
                priceType
            });
        }

        const discountMinor = toMinor(discountAmount, currency);

        if (discountMinor > subtotalMinor) {
            throw fail(400, "Discount cannot be larger than the subtotal.");
        }

        const totalMinor = subtotalMinor - discountMinor;

        const wasl = await waslModel.createWasl(
            customerName,
            customerId,
            saleType,
            currency,
            fromMinor(subtotalMinor, currency),
            fromMinor(discountMinor, currency),
            fromMinor(totalMinor, currency),
            client
        );

        const savedItems = [];

        for (const item of waslItems) {
            const savedItem = await waslItemModel.createWaslItem(
                wasl.wasl_id,
                item.productId,
                item.unitId,
                item.productName,
                item.unitName,
                item.quantity,
                item.unitPrice,
                item.subtotal,
                item.priceType,
                client
            );

            savedItems.push(savedItem);
        }

        await client.query("COMMIT");
        transactionStarted = false;

        res.status(201).json({
            message: "Wasl created successfully.",
            wasl: wasl,
            items: savedItems
        });
    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK");
        }

        console.error("Error creating wasl:", error.message);

        if (error.status) {
            return res.status(error.status).json({
                message: error.message,
                code: error.code
            });
        }

        res.status(500).json({
            message: "Failed to create wasl."
        });
    } finally {
        client.release();
    }
};

const getWasls = async (req, res) => {
    try {
        const limit = Math.min(
            Math.max(parseInt(req.query.limit, 10) || 300, 1),
            1000
        );

        const wasls = await waslModel.getAllWasls(limit);

        res.status(200).json(wasls);
    } catch (error) {
        console.error("Error fetching wasls:", error.message);

        res.status(500).json({
            message: "Failed to fetch wasls."
        });
    }
};

const getWaslById = async (req, res) => {
    try {
        const waslId = Number(req.params.id);

        if (!Number.isInteger(waslId) || waslId <= 0) {
            return res.status(400).json({
                message: "Invalid wasl ID."
            });
        }

        const wasl = await waslModel.getWaslById(waslId);

        if (!wasl) {
            return res.status(404).json({
                message: "Wasl not found."
            });
        }

        const items = await waslItemModel.getItemsByWaslId(waslId);
        const returns = await waslReturnModel.getReturnsByWaslId(waslId);

        res.status(200).json({
            wasl: wasl,
            items: items,
            returns: returns,
            return_status: getReturnStatus(items)
        });
    } catch (error) {
        console.error("Error fetching wasl:", error.message);

        res.status(500).json({
            message: "Failed to fetch wasl."
        });
    }
};

const deleteWasl = async (req, res) => {
    const waslId = Number(req.params.id);

    if (!Number.isInteger(waslId) || waslId <= 0) {
        return res.status(400).json({
            message: "Invalid wasl ID."
        });
    }

    const client = await pool.connect();
    let transactionStarted = false;

    try {
        await client.query("BEGIN");
        transactionStarted = true;

        const wasl = await waslModel.getWaslForUpdate(waslId, client);

        if (!wasl) {
            throw fail(404, "Wasl not found.");
        }

        // A wasl that has returns is part of the financial history (refunds,
        // customer debt, reports), so it is kept.
        const returnsCount = await waslReturnModel.countReturnsByWaslId(
            waslId,
            client
        );

        if (returnsCount > 0) {
            throw fail(
                409,
                "This wasl has returns, so it cannot be deleted.",
                "HAS_RETURNS"
            );
        }

        // Deleting a credit wasl lowers the debt of its customer (in the
        // currency of the wasl). It is only allowed while the customer has not
        // already paid more than what would remain.
        if (wasl.sale_type === "credit") {
            await customerModel.lockCustomer(wasl.customer_id, client, true);

            const balanceMinor = toMinor(
                Number(
                    await customerModel.getBalance(
                        wasl.customer_id,
                        wasl.currency,
                        client
                    )
                ),
                wasl.currency
            );

            if (balanceMinor - toMinor(Number(wasl.total), wasl.currency) < 0) {
                throw fail(
                    409,
                    "This credit wasl cannot be deleted because the customer has already paid more than the remaining debt.",
                    "BALANCE_TOO_LOW"
                );
            }
        }

        // The goods of a deleted wasl go back into stock (tracked units only)
        const items = await waslItemModel.getItemsByWaslId(waslId);

        for (const item of items) {
            if (item.unit_id !== null) {
                await productUnitModel.increaseStock(
                    item.unit_id,
                    Number(item.quantity),
                    client
                );
            }
        }

        await waslModel.deleteWasl(waslId, client);

        await client.query("COMMIT");
        transactionStarted = false;

        res.status(200).json({
            message: "Wasl deleted successfully.",
            wasl: wasl
        });
    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK");
        }

        console.error("Error deleting wasl:", error.message);

        if (error.status) {
            return res.status(error.status).json({
                message: error.message,
                code: error.code
            });
        }

        res.status(500).json({
            message: "Failed to delete wasl."
        });
    } finally {
        client.release();
    }
};

const getWaslSummary = async (req, res) => {
    try {
        const currency = readCurrency(req, res);

        if (!currency) {
            return;
        }

        const summary = await waslModel.getWaslSummary(currency);

        res.status(200).json({ currency, ...summary });
    } catch (error) {
        console.error("Error fetching wasl summary:", error.message);

        res.status(500).json({
            message: "Failed to fetch wasl summary."
        });
    }
};

const getTodayWasls = async (req, res) => {
    try {
        const currency = readCurrency(req, res);

        if (!currency) {
            return;
        }

        const summary = await waslModel.getTodayWasls(currency);

        res.status(200).json({ currency, ...summary });
    } catch (error) {
        console.error("Error fetching today's wasls:", error.message);

        res.status(500).json({
            message: "Failed to fetch today's wasls."
        });
    }
};

const getWaslsByDate = async (req, res) => {
    try {
        const currency = readCurrency(req, res);

        if (!currency) {
            return;
        }

        const wasls = await waslModel.getWaslsByDate(currency);

        res.status(200).json(wasls);
    } catch (error) {
        console.error("Error fetching wasls by date:", error.message);

        res.status(500).json({
            message: "Failed to fetch wasls by date."
        });
    }
};

const getTopSellingProducts = async (req, res) => {
    try {
        const currency = readCurrency(req, res);

        if (!currency) {
            return;
        }

        const products = await waslItemModel.getTopSellingProducts(currency);

        res.status(200).json(products);
    } catch (error) {
        console.error("Error fetching top-selling products:", error.message);

        res.status(500).json({
            message: "Failed to fetch top-selling products."
        });
    }
};

module.exports = {
    createWasl,
    getWasls,
    getWaslById,
    deleteWasl,
    getWaslSummary,
    getTodayWasls,
    getWaslsByDate,
    getTopSellingProducts
};
