# Static delivery of managed Website versions

This optional Worker route reads the ZIP selected by the OSDK Website
version API. The public API origin, DNSLink sites and static application
origins have separate roles. Do not add API or identity hosts to the
dedicated host list. No DNS, certificate, client or production route is
created by this change.

## Configuration

- Reserve a dedicated HTTPS hostname in `FOUNDRY_WEBSITE_HOSTS`, a
  comma-separated list of lowercase DNS names without schemes or ports.
  Reserve its subdomains as well. Avoid overlapping hosts. A configured
  DNSLink suffix has precedence.
- Include that exact hostname in the `subdomains` array of exactly one
  managed Website registration in `FOUNDRY_DEVELOPER_RELEASES`. Use
  `managed: true`, the application RID and an empty `versions` array.
  Publication uses the existing deployment API and its readers and writers.
- Provision the existing execution coordinator and separate
  `FOUNDRY_WEBSITE_KEY` for authenticated storage. Keep these keys and
  all client credentials out of the site archive.
- For views, add `websiteViewers` to the same release registry. Each grant
  contains `issuer`, `subject`, `clientId` and `applicationRids`. Set
  `issuer` to `https://auth.awai.network` and match the authenticated
  subject and client exactly. A preview also requires a matching
  `websitePreviewers` grant. Neither registration grants API access.

Every GET and HEAD needs a verified bearer token. The Worker uses
`FOUNDRY_OAUTH_JWKS` and the Yataverse audience. The deployment scope is
accepted with a view grant. A view-only token bearing
`third-party-application:view-application-website` is accepted for the
deployed site. The latter name follows the
[Foundry viewer operation](https://www.palantir.com/docs/foundry/developer-console/permissions).
It is a local mapping. Confirm issuer support before relying on it.
Preview also requires `third-party-application:deploy-application-website`.
Restricted clients cannot use this route.

Browser deployments need an authenticated ingress that supplies the token
on each request, including assets and the preview origin. Do not put API
tokens in page scripts, query strings or HTML. This route does not start
a browser login or provide a session. Without an identity the response is
401. Never assume that a browser forwards authorization across origins.

## Routing and verification

- Deploy, switch and undeploy through the API host. Test the actual HTML
  and asset bytes on the dedicated host. No active version yields 404.
- The CLI URL `/.system/preview?previewVersion=<version>` redirects to an
  isolated origin under the configured host. The label is derived from
  the application, version and archive bytes. Configure wildcard TLS and
  routing separately if previews are needed. The Worker checks permission
  on every request. Removing or replacing the version invalidates the old
  link when its bytes are no longer present.
- Exact paths, extensionless HTML and directory indexes follow
  [Foundry route matching](https://www.palantir.com/docs/foundry/developer-console/deploy-custom-application-on-foundry).
  Unmatched application routes serve `404.html` with status 404 if present,
  otherwise the root index. Reserved API paths never receive this fallback.
- The Worker reads the selected file from the authenticated archive
  and verifies the ZIP checksum before returning it. Responses are private
  and uncached. Resource loading is same-origin by default. Service worker
  installation and cross-origin embedding are disabled.
- Before removing an origin from configuration, remove the corresponding
  ingress route. Keep the host reserved until it no longer routes here.

This implementation covers versioned Website ZIPs. Snapshot URLs, custom
CSP or CORS rules, Marketplace remapping and browser login are outside
the tested delivery path.
