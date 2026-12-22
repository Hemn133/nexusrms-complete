// Retail / wholesale price of a unit.
//
//   quantity below the wholesale minimum   -> retail price
//   quantity at or above the minimum       -> wholesale price
//
// A unit without a wholesale price is always retail. The quantity is the whole
// quantity of that unit in the wasl, and the server is the one that decides.

const toThousandths = (quantity) => Math.round(Number(quantity) * 1000);

const hasWholesale = (unit) =>
    unit.wholesale_price !== null &&
    unit.wholesale_price !== undefined &&
    unit.wholesale_min_quantity !== null &&
    unit.wholesale_min_quantity !== undefined;

// unit: { retail_price, wholesale_price, wholesale_min_quantity }
// returns { price, type }  type = "retail" | "wholesale"
const getUnitPrice = (unit, quantity) => {
    if (
        hasWholesale(unit) &&
        toThousandths(quantity) >= toThousandths(unit.wholesale_min_quantity)
    ) {
        return { price: Number(unit.wholesale_price), type: "wholesale" };
    }

    return { price: Number(unit.retail_price), type: "retail" };
};

module.exports = {
    toThousandths,
    hasWholesale,
    getUnitPrice
};
