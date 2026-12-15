// Drafted by the import scripts. Changes to role, idempotent, destructive, action and tags are
// kept when it is imported again; everything else comes from the test basis.
import { defineCollection } from '@core/collection';

export const storeCollection = defineCollection({
  api: 'petstore',
  resource: 'store',
  basePath: '/store',
  endpoints: {
    getInventory: {
      method: 'GET',
      path: '/inventory',
      role: 'standard',
      idempotent: true,
      destructive: false,
      responses: [200, 'default'],
      security: [['api_key']],
    },
    placeOrder: {
      method: 'POST',
      path: '/order',
      role: null,
      idempotent: false,
      destructive: true,
      responses: [200, 400, 422, 'default'],
      security: [],
      action: 'create',
    },
    getOrderById: {
      method: 'GET',
      path: '/order/:orderId',
      role: null,
      idempotent: true,
      destructive: false,
      responses: [200, 400, 404, 'default'],
      security: [],
      action: 'get',
    },
    deleteOrder: {
      method: 'DELETE',
      path: '/order/:orderId',
      role: null,
      idempotent: true,
      destructive: true,
      responses: [200, 400, 404, 'default'],
      security: [],
      action: 'remove',
    },
  },
});
