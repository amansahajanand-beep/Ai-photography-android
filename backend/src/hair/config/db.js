const mongoose = require("mongoose");

// The hair section keeps its own database (usage limits + generation history),
// on a separate connection from the AI Photography catalog.
const connection = mongoose.createConnection();

async function connectDB() {
    const uri = process.env.HAIR_MONGODB_URI || process.env.MONGODB_URI;

    if (!uri) {
        throw new Error("HAIR_MONGODB_URI (or MONGODB_URI) is required");
    }

    await connection.openUri(uri);
    console.log(`Hair MongoDB connected ("${connection.name}")`);
}

async function disconnectDB() {
    await connection.close();
    console.log("Hair MongoDB disconnected");
}

module.exports = { connection, connectDB, disconnectDB };
