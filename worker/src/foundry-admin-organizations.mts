// Thin Worker adapter delegating Foundry Admin v2 Organizations,
// OrganizationGuestMembers, OrganizationRoleAssignments & Roles handling to the
// shared Node + workerd implementation (zero Durable Objects).
export {
  adminOrganizationRoute,
  adminOrganizationsAllowedMethods,
  adminOrganizationsOperationPath,
  adminOrganizationsPermissionError,
  adminOrganizationsRequiredScopes,
  handleAdminOrganizationsRequest,
  type AdminAvailableOrganizationRole,
  type AdminOrganization,
  type AdminOrganizationConfigEntry,
  type AdminOrganizationDirectoryConfig,
  type AdminOrganizationGuestMember,
  type AdminOrganizationRoleAssignment,
  type AdminOrganizationRoute,
  type AdminOrganizationsResult,
  type AdminRole,
  type AdminRoleConfigEntry,
  type AdminRoleContext,
} from '../../src/osdk/admin-organizations.mts';
