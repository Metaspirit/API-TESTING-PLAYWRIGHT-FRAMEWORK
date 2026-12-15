import type { APIResponse } from '@playwright/test';
import type { ApiClient, CallOptions } from './ApiClient';
import { pathParamNames, type Collection, type CrudAction } from './collection';
import { ConfigError } from './errors';

type EndpointKey<T extends Collection> = Extract<keyof T['endpoints'], string>;
type Id = string | number;

/**
 * Calls the endpoints of one collection. The CRUD shortcuts use each endpoint's `action`; an id
 * fills the last path parameter, and parent ids go in `options.params`.
 */
export class BaseResource<T extends Collection = Collection> {
  constructor(
    protected readonly client: ApiClient,
    readonly collection: T,
    protected readonly role?: string,
  ) {}

  call(endpoint: EndpointKey<T>, options: CallOptions = {}): Promise<APIResponse> {
    return this.client.call(this.collection, endpoint, {
      ...(this.role === undefined ? {} : { role: this.role }),
      ...options,
    });
  }

  list(options?: CallOptions): Promise<APIResponse> {
    return this.perform('list', undefined, options);
  }

  get(id: Id, options?: CallOptions): Promise<APIResponse> {
    return this.perform('get', id, options);
  }

  create(body: unknown, options?: CallOptions): Promise<APIResponse> {
    return this.perform('create', undefined, { ...options, body });
  }

  /** Where the path has no id parameter, the API expects the id inside the body. */
  update(id: Id, body: unknown, options?: CallOptions): Promise<APIResponse> {
    return this.perform('update', id, { ...options, body });
  }

  remove(id: Id, options?: CallOptions): Promise<APIResponse> {
    return this.perform('remove', id, options);
  }

  /** Async so that configuration errors reject like every other failure. */
  private async perform(
    action: CrudAction,
    id: Id | undefined,
    options: CallOptions = {},
  ): Promise<APIResponse> {
    const { api, resource, basePath, endpoints } = this.collection;
    const found = Object.entries(endpoints).find(([, endpoint]) => endpoint.action === action);
    if (!found) throw new ConfigError(`${api}/${resource} has no endpoint with action "${action}"`);

    const [key, endpoint] = found;
    const idParam = pathParamNames(basePath + endpoint.path).at(-1);
    const params =
      id !== undefined && idParam ? { ...options.params, [idParam]: id } : options.params;
    return this.call(key as EndpointKey<T>, { ...options, ...(params ? { params } : {}) });
  }
}
