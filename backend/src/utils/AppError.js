// An error whose message is safe to show to the customer.
class AppError extends Error {
    constructor(message, status = 400, cause) {
        super(message);
        this.name = "AppError";
        this.status = status;
        if (cause) this.cause = cause;
    }
}

module.exports = AppError;
