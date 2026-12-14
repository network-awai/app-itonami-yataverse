// Thin Worker adapter delegating Foundry Admin v2 Markings, MarkingCategories,
// MarkingMembers, MarkingRoleAssignments & CBAC handling to the shared Node +
// workerd implementation (zero Durable Objects).
export {
  adminMarkingRoute,
  adminMarkingsAllowedMethods,
  adminMarkingsOperationPath,
  adminMarkingsPermissionError,
  adminMarkingsRequiredScopes,
  handleAdminMarkingsRequest,
  type AdminMarking,
  type AdminMarkingCategory,
  type AdminMarkingCategoryPermissions,
  type AdminMarkingMember,
  type AdminMarkingRoleAssignment,
  type AdminMarkingRoute,
  type AdminMarkingsResult,
  type ClassificationBannerDisplayType,
  type MarkingCategoryRole,
  type MarkingCategoryType,
  type MarkingProminence,
  type MarkingRole,
  type MarkingType,
} from '../../src/osdk/admin-markings.mts';
