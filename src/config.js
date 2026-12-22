'use strict';

// Central configuration. Everything comes from environment variables with
// demo defaults so the app runs immediately with `npm start`.
// In production ALWAYS set ADMIN_PASSWORD, KITCHEN_PASSWORD, TABLE_SECRET
// and UPI_ID to real values.

module.exports = {
  port: Number(process.env.PORT) || 3000,
  adminUser: process.env.ADMIN_USER || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'admin123',
  kitchenUser: process.env.KITCHEN_USER || 'kitchen',
  kitchenPassword: process.env.KITCHEN_PASSWORD || 'kitchen123',
  // Secret used to sign per-table QR links so customers cannot change the
  // table number in the URL. Changing it invalidates already-printed QR
  // stands — reprint them from the admin QR tab afterwards.
  tableSecret: process.env.TABLE_SECRET || 'demo-table-secret-change-me',
  upiId: process.env.UPI_ID || 'manipalrasoi@okhdfcbank',
  restaurantName: process.env.RESTAURANT_NAME || 'Manipal Rasoi',
  gstPercent: Number(process.env.GST_PERCENT ?? 5),
  tableCount: Number(process.env.TABLE_COUNT) || 10,
  // Public base URL baked into table QR codes. If unset, routes fall back
  // to the origin of the incoming request (fine for local testing).
  baseUrl: (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, ''),
};
