const crypto = require("crypto");
const password = process.argv[2];
if (!password || password.length < 12) {
  console.error('Usage: node make-password-hash.js "a-unique-password-at-least-12-chars"');
  process.exit(1);
}
const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(password, salt, 64);
console.log(`scrypt$${salt.toString("hex")}$${hash.toString("hex")}`);