// Thin Worker adapter delegating Foundry Admin v2 Enrollments,
// AuthenticationProviders, EnrollmentRoleAssignments, Hosts,
// GroupMembershipExpirationPolicies, GroupProviderInfos, UserProviderInfos &
// CbacBanners.getForResources handling to the shared Node + workerd
// implementation (zero Durable Objects).
export {
  adminEnrollmentAuthAllowedMethods,
  adminEnrollmentAuthOperationPath,
  adminEnrollmentAuthPermissionError,
  adminEnrollmentAuthRequiredScopes,
  adminEnrollmentAuthRoute,
  handleAdminEnrollmentAuthRequest,
  type AdminAuthenticationProtocol,
  type AdminAuthenticationProvider,
  type AdminCertificateInfo,
  type AdminCertificateUsageType,
  type AdminEnrollment,
  type AdminEnrollmentAuthResult,
  type AdminEnrollmentAuthRoute,
  type AdminEnrollmentConfigEntry,
  type AdminEnrollmentDirectoryConfig,
  type AdminEnrollmentRoleAssignment,
  type AdminHost,
  type AdminProviderInfo,
  type AdminSamlServiceProviderMetadata,
} from '../../src/osdk/admin-enrollment-auth.mts';
