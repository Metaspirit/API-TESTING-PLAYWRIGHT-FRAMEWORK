import { apis } from '@collections/index';
import { createApiTest } from './createApiTest';

/** Import `test` and `expect` from here in every API test. */
export const test = createApiTest(apis);
export { expect } from '@assertions/matchers';
