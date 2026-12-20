#!/usr/bin/env node
'use strict';

// Local signing helper. It never sends a request or reads application config.
// Keep the payload file on one UTF-8 line, without a trailing newline, so the
// Postman raw-body variable is byte-for-byte identical to the signed input.
const fs = require('node:fs');
const crypto = require('node:crypto');

const [mode, first, second] = process.argv.slice(2);
if (mode === 'webhook') {
  if (!first || second) {
    console.error('Usage: node sign-webhook.js webhook <payload-file>');
    process.exit(2);
  }
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    console.error('Set RAZORPAY_WEBHOOK_SECRET to your LOCAL TEST webhook secret.');
    process.exit(2);
  }
  const bytes = fs.readFileSync(first);
  const rawBody = bytes.toString('utf8');
  if (Buffer.from(rawBody, 'utf8').compare(bytes) !== 0 ||
      rawBody.includes('\n') || rawBody.includes('\r') || rawBody.charCodeAt(0) === 0xfeff) {
    console.error('Payload must be one UTF-8 line, with no BOM or newline.');
    process.exit(2);
  }
  const signature = crypto.createHmac('sha256', secret).update(bytes).digest('hex');
  console.log(JSON.stringify({ rawBody, signature }));
} else if (mode === 'checkout') {
  if (!first || !second) {
    console.error('Usage: node sign-webhook.js checkout <order-id> <payment-id>');
    process.exit(2);
  }
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) {
    console.error('Set RAZORPAY_KEY_SECRET to your LOCAL TEST key secret.');
    process.exit(2);
  }
  const signature = crypto.createHmac('sha256', secret)
    .update(`${first}|${second}`).digest('hex');
  console.log(JSON.stringify({ orderId: first, paymentId: second, signature }));
} else {
  console.error('Usage: node sign-webhook.js webhook <payload-file> | checkout <order-id> <payment-id>');
  process.exit(2);
}
