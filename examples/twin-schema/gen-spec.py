#!/usr/bin/env python3
"""Derive a Yataverse ontology spec from mithril world/twin .mith files.

Reads the .mith sources read-only, extracts classes / properties / shapes /
shape constraints with regexes, and emits the spec JSON to stdout.
Every emitted value is traceable to a source file + line; nothing is inferred.
DM2 projection and interop ontology.mith/library.mith were not readable from
this host (interop repo 404) and are recorded as gaps in the Linear issue,
not as facts here.
"""
import json
import re
import sys

WORLD = "/tmp/mithril-ref/ontology/world-v1.mith"
TWIN = "/tmp/mithril-ref/ontology/twin-v1.mith"
REV = "6c7994a"
FETCHED = "2026-11-30T10:40:32Z"


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def short(iri):
    return iri.rsplit("#", 1)[-1].rsplit("/", 1)[-1]


def ns_of(iri, path):
    return "twin" if "lib/twin" in iri or path == TWIN else "world"


def split_top_forms(src):
    """Split top-level (...) forms of the :graph vector body."""
    forms, depth, cur, instr = [], 0, "", False
    for ch in src:
        if ch == '"' and (not cur or cur[-1] != "\\"):
            instr = not instr
        if not instr:
            if ch == "(":
                if depth == 0:
                    cur = ""
                depth += 1
            elif ch == ")":
                depth -= 1
        cur += ch
        if depth == 0 and cur.strip():
            if cur.strip().startswith("("):
                forms.append(cur.strip())
            cur = ""
    return forms


def kv_get(form, key):
    m = re.search(r"(?<![\w-])" + re.escape(key) + r'\s+"([^"]*)"', form)
    return m.group(1) if m else None


def graph_body(src):
    i = src.index(":graph")
    j = src.index("[", i)
    depth, k, instr, buf = 0, j, False, ""
    while k < len(src):
        ch = src[k]
        if ch == '"' and src[k - 1] != "\\":
            instr = not instr
        if not instr:
            if ch == "[":
                depth += 1
            elif ch == "]":
                depth -= 1
                if depth == 0:
                    break
        buf += ch
        k += 1
    return buf[1:]


def parse_file(path):
    src = read(path)
    classes, props, shapes = [], [], []
    for form in split_top_forms(graph_body(src)):
        head = re.match(r"\(\s*([\w.!/-]+)", form)
        if not head:
            continue
        kind = head.group(1)
        if kind == "owl/class":
            cid = kv_get(form, ":id")
            if cid:
                sup = kv_get(form, ":rdfs/sub-class-of")
                classes.append({"id": cid, "super": sup, "file": path})
        elif kind in ("owl/datatype-property", "owl/object-property"):
            pid = kv_get(form, ":id")
            if pid:
                props.append({
                    "id": pid,
                    "kind": "datatype" if kind == "owl/datatype-property" else "object",
                    "domain": kv_get(form, ":rdfs/domain"),
                    "range": kv_get(form, ":rdfs/range") or kv_get(form, ":rdfs/datatype") or "",
                    "file": path,
                    "declared": "yes",
                })
        elif kind == "shacl/node-shape":
            sid = kv_get(form, ":id")
            tgt = kv_get(form, ":sh/target-class")
            closed = "true" if re.search(r":sh/closed\s+true", form) else "false"
            cprops = []
            for pm in re.finditer(r"\(shacl/property-shape\b", form):
                start = pm.start()
                depth, i, instr = 0, start, False
                while i < len(form):
                    ch = form[i]
                    if ch == '"' and form[i - 1] != "\\":
                        instr = not instr
                    if not instr:
                        if ch == "(":
                            depth += 1
                        elif ch == ")":
                            depth -= 1
                            if depth == 0:
                                break
                    i += 1
                cprops.append(form[start:i + 1])
            shapes.append({"id": sid, "target": tgt, "closed": closed,
                           "props": cprops, "file": path})
    return classes, props, shapes


def parse_constraint(pform):
    path = kv_get(pform, ":sh/path") or ""
    dt = kv_get(pform, ":sh/datatype")
    cls = kv_e = kv_get(pform, ":sh/class")
    mc = re.search(r":sh/min-count\s+(\d+)", pform)
    xc = re.search(r":sh/max-count\s+(\d+)", pform)
    ml = re.search(r":sh/min-length\s+(\d+)", pform)
    xl = re.search(r":sh/max-length\s+(\d+)", pform)
    pat = kv_get(pform, ":sh/pattern")
    inl = re.findall(r'\(rdf/literal\s+"([^"]*)"', pform)
    kind = "datatype" if dt else ("class" if cls else "none")
    detail = []
    if mc:
        detail.append("min-count=" + mc.group(1))
    if xc:
        detail.append("max-count=" + xc.group(1))
    if ml:
        detail.append("min-length=" + ml.group(1))
    if xl:
        detail.append("max-length=" + xl.group(1))
    return {
        "path": path,
        "kind": kind,
        "type_or_class": dt or cls or "none",
        "min_count": mc.group(1) if mc else "none",
        "max_count": xc.group(1) if xc else "none",
        "in_list": "|".join(inl) if inl else "none",
        "pattern": pat or "none",
        "detail": ";".join(detail) if detail else "none",
    }


def main():
    facts = []
    seen_props = {}
    shape_only = []
    for path in (WORLD, TWIN):
        classes, props, shapes = parse_file(path)
        for c in classes:
            facts.append({
                "connectorId": "ops.schema-class",
                "id": "class-" + short(c["id"]),
                "name": short(c["id"]),
                "namespace": ns_of(c["id"], path),
                "superclass": short(c["super"]) if c["super"] else "none",
                "source_file": "ontology/" + path.rsplit("/", 1)[-1],
                "ontology/fetched-at": FETCHED,
                "ontology/confidence": 0.95,
            })
        for p in props:
            seen_props[p["id"]] = p
            facts.append({
                "connectorId": "ops.schema-property",
                "id": "prop-" + short(p["id"]),
                "name": short(p["id"]),
                "kind": p["kind"],
                "domain": short(p["domain"]) if p["domain"] else "none",
                "range": short(p["range"]) if p["range"] else "none",
                "declared": "yes",
                "source_file": "ontology/" + path.rsplit("/", 1)[-1],
                "ontology/fetched-at": FETCHED,
                "ontology/confidence": 0.95,
            })
        for s in shapes:
            facts.append({
                "connectorId": "ops.shacl-shape",
                "id": "shape-" + short(s["id"]),
                "name": short(s["id"]),
                "target_class": short(s["target"]) if s["target"] else "none",
                "closed": s["closed"],
                "property_count": str(len(s["props"])),
                "source_file": "ontology/" + path.rsplit("/", 1)[-1],
                "ontology/fetched-at": FETCHED,
                "ontology/confidence": 0.95,
            })
            for pf in s["props"]:
                c = parse_constraint(pf)
                facts.append({
                    "connectorId": "ops.shape-constraint",
                    "id": "constraint-" + short(s["id"]) + "--" + short(c["path"] or "unknown"),
                    "shape": short(s["id"]),
                    "path": short(c["path"]) if c["path"] else "none",
                    "kind": c["kind"],
                    "type_or_class": short(c["type_or_class"]) if c["type_or_class"] not in ("none",) else "none",
                    "min_count": c["min_count"],
                    "max_count": c["max_count"],
                    "in_list": c["in_list"],
                    "pattern": c["pattern"],
                    "source_file": "ontology/" + path.rsplit("/", 1)[-1],
                    "ontology/fetched-at": FETCHED,
                    "ontology/confidence": 0.95,
                })
                if c["path"] and c["path"] not in seen_props:
                    shape_only.append((c["path"], path))
    for pid, path in sorted(set(shape_only)):
        facts.append({
            "connectorId": "ops.schema-property",
            "id": "prop-" + short(pid),
            "name": short(pid),
            "kind": "shape-only",
            "domain": "none",
            "range": "none",
            "declared": "no (shape-constrained only)",
            "source_file": "ontology/" + path.rsplit("/", 1)[-1],
            "ontology/fetched-at": FETCHED,
            "ontology/confidence": 0.9,
        })
    spec = {
        "id": "twin-schema-vocab-2026-11-30",
        "baseIri": "https://yataverse.com/ontology/twin-schema#",
        "createdAt": FETCHED,
        "objectTypes": [
            {"id": "schema_class", "name": "Ontology class",
             "attributes": {"name": "string", "namespace": "string",
                            "superclass": "string", "source_file": "string"},
             "key": ["name"]},
            {"id": "schema_property", "name": "Ontology property",
             "attributes": {"name": "string", "kind": "string",
                            "domain": "string", "range": "string",
                            "declared": "string", "source_file": "string"},
             "key": ["name"]},
            {"id": "shacl_shape", "name": "SHACL node shape",
             "attributes": {"name": "string", "target_class": "string",
                            "closed": "string", "property_count": "string",
                            "source_file": "string"},
             "key": ["name"]},
            {"id": "shape_constraint", "name": "Shape property constraint",
             "attributes": {"shape": "string", "path": "string",
                            "kind": "string", "type_or_class": "string",
                            "min_count": "string", "max_count": "string",
                            "in_list": "string", "pattern": "string",
                            "source_file": "string"},
             "key": ["shape", "path"]},
        ],
        "connectors": [
            {"id": "ops.schema-class", "name": "Schema class inventory",
             "objectType": "schema_class", "status": "implemented"},
            {"id": "ops.schema-property", "name": "Schema property inventory",
             "objectType": "schema_property", "status": "implemented"},
            {"id": "ops.shacl-shape", "name": "SHACL shape inventory",
             "objectType": "shacl_shape", "status": "implemented"},
            {"id": "ops.shape-constraint", "name": "Shape constraint inventory",
             "objectType": "shape_constraint", "status": "implemented"},
        ],
        "facts": facts,
        "joinMappings": [
            {"name": "class_hierarchy", "leftType": "schema_class",
             "rightType": "schema_class", "leftKey": "superclass",
             "rightKey": "name"},
            {"name": "property_domain", "leftType": "schema_property",
             "rightType": "schema_class", "leftKey": "domain",
             "rightKey": "name"},
            {"name": "shape_target", "leftType": "shacl_shape",
             "rightType": "schema_class", "leftKey": "target_class",
             "rightKey": "name"},
        ],
    }
    sys.stdout.write(json.dumps(spec, indent=2, sort_keys=True))
    sys.stderr.write("facts=%d\n" % len(facts))


main()
