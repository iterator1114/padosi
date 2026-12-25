import type { FastifyPluginAsync } from 'fastify';
import { analyticsModule } from './analytics/routes.js';
import { auditModule } from './audit/routes.js';
import { claimsModule } from './claims/routes.js';
import { colonyModule } from './colony/routes.js';
import { colonySetupModule } from './colony-setup/routes.js';
import { complaintsModule } from './complaints/routes.js';
import { configModule } from './config/routes.js';
import { householdModule } from './household/routes.js';
import { identityModule } from './identity/routes.js';
import { essentialsModule } from './essentials/routes.js';
import { featureFlagsModule } from './feature-flags/routes.js';
import { feedModule } from './feed/routes.js';
import { moderationModule } from './moderation/routes.js';
import { noticesModule } from './notices/routes.js';
import { notificationsModule } from './notifications/routes.js';
import { opsModule } from './ops/routes.js';
import { opsUsersModule } from './ops-users/routes.js';
import { rwaModule } from './rwa/routes.js';
import { rwaSettingsModule } from './rwa-settings/routes.js';
import { statusModule } from './status/routes.js';
import { uploadsModule } from './uploads/routes.js';
import { verificationModule } from './verification/routes.js';

/**
 * Every module is a Fastify plugin mounted under /v1. Modules never import each other's repos:
 * they call another module's service or react to its events. That keeps each module extractable
 * into its own service at Stage 2 (alerts, payments, notifications first).
 */
export const registerModules: FastifyPluginAsync = async (app) => {
  await app.register(identityModule);
  await app.register(colonyModule);
  await app.register(verificationModule);
  await app.register(rwaModule);
  await app.register(uploadsModule);
  await app.register(opsModule);
  await app.register(opsUsersModule);
  await app.register(notificationsModule);
  await app.register(noticesModule);
  await app.register(feedModule);
  await app.register(moderationModule);
  await app.register(statusModule);
  await app.register(essentialsModule);
  await app.register(claimsModule);
  await app.register(colonySetupModule);
  await app.register(rwaSettingsModule);
  await app.register(complaintsModule);
  await app.register(configModule);
  await app.register(featureFlagsModule);
  await app.register(auditModule);
  await app.register(householdModule);
  await app.register(analyticsModule);
};
