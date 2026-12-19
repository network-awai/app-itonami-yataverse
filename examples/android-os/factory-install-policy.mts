export const factoryInstallPolicySourceId = 'awai-factory-nvme-overwrite-owner-decision';

export const factoryInstallPolicies = [{
  policyId: 'awai-production-factory-nvme-overwrite',
  label: 'Awai OS 出荷用セットアップの内蔵 NVMe 上書き',
  sourceId: factoryInstallPolicySourceId,
  approvedOn: '2026-12-03',
  status: 'owner-approved',
  operation: 'factory-install',
  devicePurpose: 'shipment',
  diskScope: 'internal-nvme',
  imageChannel: 'production',
}];

type Policy = {
  policyId: string;
  status: string;
  operation: string;
  devicePurpose: string;
  diskScope: string;
  imageChannel: string;
};

type InstallRequest = {
  operation: string;
  devicePurpose: string;
  diskScope: string;
  imageChannel: string;
  shipmentDeviceId: string;
  connectedDeviceId: string;
  verifiedProductImageSha256?: string;
  installImageSha256?: string;
};

export function evaluateFactoryInstall(policy: Policy | undefined, request: InstallRequest) {
  if (!policy || policy.status !== 'owner-approved' ||
      request.operation !== policy.operation || request.devicePurpose !== policy.devicePurpose ||
      request.diskScope !== policy.diskScope || request.imageChannel !== policy.imageChannel ||
      !request.shipmentDeviceId || request.connectedDeviceId !== request.shipmentDeviceId) {
    return { overwriteApproved: false, installReady: false, reason: 'outside-policy' } as const;
  }
  const verifiedDigest = request.verifiedProductImageSha256 ?? '';
  const installReady = /^[a-f0-9]{64}$/.test(verifiedDigest) && request.installImageSha256 === verifiedDigest;
  return {
    policyId: policy.policyId,
    overwriteApproved: true,
    installReady,
    reason: installReady ? 'verified-product-image' : 'verified-product-image-required',
  } as const;
}
