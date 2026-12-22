const pool = require("../config/db");
const productModel = require("../models/productModel");
const productUnitModel = require("../models/productUnitModel");
const { hasValidPrecision, isCurrency } = require("../utils/currency");
const { parseAmount } = require("../utils/numbers");

const MAX_PRICE = 100000000000;

// Optional number: empty / null / undefined means "nothing"
const isEmpty = (value) =>
    value === undefined || value === null || value === "";

// Check the request body of create / update product.
// Returns { error } or the cleaned { name, currency, units }.
const validateProductBody = (body) => {
    const { name, currency, units } = body;

    if (typeof name !== "string" || !name.trim()) {
        return { error: "Product name is required." };
    }

    if (name.trim().length > 150) {
        return { error: "Product name is too long." };
    }

    // The currency of the product: all its prices are in it
    if (!isCurrency(currency)) {
        return { error: "Currency must be USD or IQD." };
    }

    if (!Array.isArray(units) || units.length === 0) {
        return { error: "Product must have at least one unit." };
    }

    if (units.length > 20) {
        return { error: "A product can have at most 20 units." };
    }

    const cleanUnits = [];

    for (const unit of units) {
        const unitName =
            typeof unit?.unit_name === "string" ? unit.unit_name.trim() : "";

        if (!unitName) {
            return { error: "Every unit needs a name." };
        }

        if (unitName.length > 50) {
            return { error: "Unit name is too long." };
        }

        // Retail price: the normal price (USD: 2 decimals, IQD: whole number)
        const retailPrice = parseAmount(unit.retail_price);

        if (
            retailPrice === null ||
            retailPrice < 0 ||
            retailPrice > MAX_PRICE ||
            !hasValidPrecision(retailPrice, currency)
        ) {
            return {
                error: `Unit "${unitName}" needs a valid retail price in ${currency}.`
            };
        }

        // Wholesale price and its minimum quantity: both, or neither
        const hasWholesalePrice = !isEmpty(unit.wholesale_price);
        const hasWholesaleQuantity = !isEmpty(unit.wholesale_min_quantity);

        let wholesalePrice = null;
        let wholesaleMinQuantity = null;

        if (hasWholesalePrice !== hasWholesaleQuantity) {
            return {
                error: `Unit "${unitName}": fill both the wholesale price and the wholesale quantity, or leave both empty.`
            };
        }

        if (hasWholesalePrice) {
            wholesalePrice = parseAmount(unit.wholesale_price);
            wholesaleMinQuantity = parseAmount(unit.wholesale_min_quantity);

            if (
                wholesalePrice === null ||
                wholesalePrice < 0 ||
                wholesalePrice > MAX_PRICE ||
                !hasValidPrecision(wholesalePrice, currency)
            ) {
                return {
                    error: `Unit "${unitName}" needs a valid wholesale price in ${currency}.`
                };
            }

            if (wholesalePrice > retailPrice) {
                return {
                    error: `Unit "${unitName}": the wholesale price cannot be higher than the retail price.`
                };
            }

            if (
                wholesaleMinQuantity === null ||
                wholesaleMinQuantity <= 0 ||
                wholesaleMinQuantity > 100000000 ||
                Math.abs(
                    wholesaleMinQuantity * 1000 -
                        Math.round(wholesaleMinQuantity * 1000)
                ) > 1e-6
            ) {
                return {
                    error: `Unit "${unitName}": the wholesale quantity must be greater than zero (at most 3 decimals).`
                };
            }
        }

        // Stock is optional. Empty = stock is not tracked for this unit.
        let stockQuantity = null;

        if (!isEmpty(unit.stock_quantity)) {
            stockQuantity = parseAmount(unit.stock_quantity);

            if (
                stockQuantity === null ||
                stockQuantity < 0 ||
                stockQuantity > 100000000 ||
                Math.abs(
                    stockQuantity * 1000 - Math.round(stockQuantity * 1000)
                ) > 1e-6
            ) {
                return {
                    error: `Stock of unit "${unitName}" must be zero or more (at most 3 decimals).`
                };
            }
        }

        // An existing unit keeps its id, so its stock and sales stay linked
        const unitId = Number(unit.unit_id);

        cleanUnits.push({
            unitId: Number.isInteger(unitId) && unitId > 0 ? unitId : null,
            unitName,
            retailPrice,
            wholesalePrice,
            wholesaleMinQuantity,
            stockQuantity
        });
    }

    return { name: name.trim(), currency, units: cleanUnits };
};

const getProducts = async (req, res) => {
    try {
        const products = await productModel.getAllProducts();

        res.status(200).json(products);
    } catch (error) {
        console.error("Error fetching products:", error.message);

        res.status(500).json({
            message: "Failed to fetch products."
        });
    }
};

const getProductById = async (req, res) => {
    try {
        const productId = Number(req.params.id);

        if (!Number.isInteger(productId) || productId <= 0) {
            return res.status(400).json({
                message: "Invalid product ID."
            });
        }

        const product = await productModel.getProductById(productId);

        if (!product) {
            return res.status(404).json({
                message: "Product not found."
            });
        }

        res.status(200).json(product);
    } catch (error) {
        console.error("Error fetching product:", error.message);

        res.status(500).json({
            message: "Failed to fetch product."
        });
    }
};

const createProduct = async (req, res) => {
    const validated = validateProductBody(req.body);

    if (validated.error) {
        return res.status(400).json({
            message: validated.error
        });
    }

    const client = await pool.connect();
    let transactionStarted = false;

    try {
        await client.query("BEGIN");
        transactionStarted = true;

        const product = await productModel.createProduct(
            validated.name,
            validated.currency,
            client
        );

        for (let i = 0; i < validated.units.length; i++) {
            const unit = validated.units[i];

            await productUnitModel.createProductUnit(
                product.product_id,
                unit.unitName,
                unit.retailPrice,
                unit.wholesalePrice,
                unit.wholesaleMinQuantity,
                unit.stockQuantity,
                i,
                client
            );
        }

        await client.query("COMMIT");
        transactionStarted = false;

        const fullProduct = await productModel.getProductById(
            product.product_id
        );

        res.status(201).json(fullProduct);
    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK");
        }

        console.error("Error creating product:", error.message);

        res.status(500).json({
            message: "Failed to create product."
        });
    } finally {
        client.release();
    }
};

const updateProduct = async (req, res) => {
    const productId = Number(req.params.id);

    if (!Number.isInteger(productId) || productId <= 0) {
        return res.status(400).json({
            message: "Invalid product ID."
        });
    }

    const validated = validateProductBody(req.body);

    if (validated.error) {
        return res.status(400).json({
            message: validated.error
        });
    }

    const client = await pool.connect();
    let transactionStarted = false;

    try {
        await client.query("BEGIN");
        transactionStarted = true;

        // Changing the currency only affects NEW wasls: every wasl keeps the
        // currency (and the prices) it was made with.
        const product = await productModel.updateProduct(
            productId,
            validated.name,
            validated.currency,
            client
        );

        if (!product) {
            await client.query("ROLLBACK");
            transactionStarted = false;

            return res.status(404).json({
                message: "Product not found."
            });
        }

        // Units are updated in place (not deleted and created again), so a unit
        // keeps its id, its stock and the link to the wasls sold from it.
        const existingUnitIds = await productUnitModel.getUnitIdsByProductId(
            productId,
            client
        );

        const keptUnitIds = [];

        for (let i = 0; i < validated.units.length; i++) {
            const unit = validated.units[i];

            const isExistingUnit =
                unit.unitId !== null &&
                existingUnitIds.includes(unit.unitId) &&
                !keptUnitIds.includes(unit.unitId);

            if (isExistingUnit) {
                await productUnitModel.updateProductUnit(
                    unit.unitId,
                    productId,
                    unit.unitName,
                    unit.retailPrice,
                    unit.wholesalePrice,
                    unit.wholesaleMinQuantity,
                    unit.stockQuantity,
                    i,
                    client
                );

                keptUnitIds.push(unit.unitId);
            } else {
                const created = await productUnitModel.createProductUnit(
                    productId,
                    unit.unitName,
                    unit.retailPrice,
                    unit.wholesalePrice,
                    unit.wholesaleMinQuantity,
                    unit.stockQuantity,
                    i,
                    client
                );

                keptUnitIds.push(created.unit_id);
            }
        }

        // Units that were removed in the form
        await productUnitModel.deleteUnitsByIds(
            existingUnitIds.filter((unitId) => !keptUnitIds.includes(unitId)),
            client
        );

        await client.query("COMMIT");
        transactionStarted = false;

        const fullProduct = await productModel.getProductById(productId);

        res.status(200).json(fullProduct);
    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK");
        }

        console.error("Error updating product:", error.message);

        res.status(500).json({
            message: "Failed to update product."
        });
    } finally {
        client.release();
    }
};

const deleteProduct = async (req, res) => {
    try {
        const productId = Number(req.params.id);

        if (!Number.isInteger(productId) || productId <= 0) {
            return res.status(400).json({
                message: "Invalid product ID."
            });
        }

        // Old wasls keep their own copy of the product name and price,
        // so a product can always be deleted safely.
        const product = await productModel.deleteProduct(productId);

        if (!product) {
            return res.status(404).json({
                message: "Product not found."
            });
        }

        res.status(200).json({
            message: "Product deleted successfully.",
            product: product
        });
    } catch (error) {
        console.error("Error deleting product:", error.message);

        res.status(500).json({
            message: "Failed to delete product."
        });
    }
};

module.exports = {
    getProducts,
    getProductById,
    createProduct,
    updateProduct,
    deleteProduct
};
