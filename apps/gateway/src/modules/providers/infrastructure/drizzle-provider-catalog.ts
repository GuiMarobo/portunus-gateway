import { Injectable } from '@nestjs/common';
import { asc, providers } from '@portunus/database';
import { DatabaseConnection } from '../../../database-connection';
import type { CatalogProvider } from '../domain/catalog-provider';
import type { ProviderCatalog } from '../domain/provider-catalog';

@Injectable()
export class DrizzleProviderCatalog implements ProviderCatalog {
  constructor(private readonly connection: DatabaseConnection) {}

  list(): Promise<CatalogProvider[]> {
    return this.connection.db
      .select({ id: providers.id, slug: providers.slug, createdAt: providers.createdAt })
      .from(providers)
      .orderBy(asc(providers.slug));
  }
}
