// Reads JSON from the server and NEVER hands back an error answer as if it were data.
// When the server answers with an error (for example a database that was not
// migrated yet), this throws, so the page can show a message.
export const fetchJson = async (url, options) => {
    const response = await fetch(url, options);

    let data = null;

    try {
        data = await response.json();
    } catch {
        data = null;
    }

    if (!response.ok) {
        const error = new Error(
            (data && data.message) || `Server error ${response.status}`
        );

        error.status = response.status;
        error.code = data && data.code;

        throw error;
    }

    return data;
};
