-- Domain coverage in the pinned catalog
SELECT d.domain_id, d.label, COUNT(c.concept_id) AS concepts
FROM android_domain d LEFT JOIN android_concept c ON d.domain_id = c.domain_id
GROUP BY d.domain_id, d.label ORDER BY d.domain_id;

-- Requirements and physical verification procedures, with source URLs
SELECT r.requirement_id, r.scope, v.verification_id, s.url
FROM android_requirement r
JOIN android_verification v ON r.requirement_id = v.requirement_id
JOIN android_source s ON r.source_id = s.source_id
WHERE v.environment = 'physical'
ORDER BY r.requirement_id, v.verification_id;

-- OTA lineage and provenance
SELECT c.label, e.predicate, t.label AS dependency, s.url
FROM android_relationship e
JOIN android_concept c ON e.subject_id = c.concept_id
JOIN android_concept t ON e.object_id = t.concept_id
JOIN android_source s ON e.source_id = s.source_id
WHERE c.domain_id = 'updates'
ORDER BY c.label, e.predicate, t.label;

-- Track scoped CDD requirements by edition
SELECT s.revision, r.requirement_id, r.label, r.scope
FROM android_requirement r JOIN android_source s ON r.source_id = s.source_id
WHERE r.authority = 'android-cdd'
ORDER BY s.revision, r.requirement_id;

-- Sources for engineering roles with period and project context
SELECT p.label AS engineer, o.label AS organization, c.label AS project,
       a.role, a.period, s.url
FROM android_contribution a
JOIN android_engineer p ON a.engineer_id = p.engineer_id
JOIN android_organization o ON a.organization_id = o.organization_id
JOIN android_concept c ON a.concept_id = c.concept_id
JOIN android_source s ON a.source_id = s.source_id
ORDER BY c.label, p.label;

-- Repository revisions, separating observed upstream heads from delivery pins
SELECT r.label AS repository, v.kind, v.ref, v.sha, v.author_name,
       v.committed_at, v.observed_at, v.source_url
FROM android_revision v JOIN android_repository r ON v.repository_id = r.repository_id
ORDER BY r.label, v.kind, v.observed_at;

-- Star counts by host with observation time; repositories without a count have NULL
SELECT r.label AS repository, r.host, s.star_count, s.observed_at, s.url
FROM android_repository r LEFT JOIN android_repository_observation s ON r.repository_id = s.repository_id
ORDER BY r.label, s.observed_at;

-- Project and standards milestones in chronological order
SELECT m.occurred, m.label AS milestone, c.label AS project, s.url
FROM android_milestone m
JOIN android_concept c ON m.concept_id = c.concept_id
JOIN android_source s ON m.source_id = s.source_id
ORDER BY m.occurred, m.label;
