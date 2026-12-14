// Thin Worker adapter delegating Foundry Admin v2 Users / Groups / GroupMembers
// / GroupMemberships handling to the shared Node + workerd implementation
// (zero Durable Objects).
export {
  ADMIN_READ_SCOPE,
  ADMIN_WRITE_SCOPE,
  adminUsersGroupsAllowedMethods,
  adminUsersGroupsOperationPath,
  adminUsersGroupsPermissionError,
  adminUsersGroupsRequiredScopes,
  adminUsersGroupsRoute,
  handleAdminUsersGroupsRequest,
  type AdminDirectoryConfig,
  type AdminGroup,
  type AdminGroupMember,
  type AdminGroupMembership,
  type AdminPrincipal,
  type AdminRequestIO,
  type AdminUser,
  type AdminUsersGroupsResult,
  type AdminUsersGroupsRoute,
  type AdminUserStatus,
} from '../../src/osdk/admin-users-groups.mts';
