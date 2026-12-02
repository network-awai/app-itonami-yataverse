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
