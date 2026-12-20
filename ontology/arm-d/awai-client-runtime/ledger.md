# 葉と D 入力の対応表（生成物）

**規則台帳 v1（final、AwaiSpec msg_e3b24532fd62）の生成物。** このファイルは `review/ledger.mts` が D 入力（`osdk-ir.json`、`eval-ir.v1.json`、`derived/lists.json`）だけから生成します。手で編集しません。

- 葉（評価 IR の手順）: 196。subject: 31。述語: 192。束縛: 308。派生定数: 23/23
- 未写像（unrepresented）の手順: 0
- 生成時の検査: 束縛のない引数、どの葉も読まない束縛、どの述語も使わない派生定数を拒否する（問題 0 件）
- D が自前の事実を足していないことの読み方: 各葉が読むのは (1) 入力 JSON の射影（束縛）、(2) 固定 SHA の定数から生成した一覧、(3) 「契約根拠」列の js 行にある正規表現・数値・文字列だけです。(3) の転記は rules.md の補助定義で js 行ごとに対応づけています。

## 1. 葉（IR 順）

| subject#手順 | 規則 ID | 種類 | 偽のとき | 短絡 | 契約根拠 | 述語の要約 |
|---|---|---|---|---|---|---|
| descriptor#1 | R01.shape | check | {field:'client-runtime', error:'invalid-shape'} | whole-evaluation | clientRuntimeProblems (js:726-888). | descriptor is a record |
| descriptor#2 | R02.keys | check | {field:'client-runtime', error:'invalid-keys'} | none | clientRuntimeProblems (js:726-888). | closed descriptor keys |
| descriptor#3 | R02.schema | check | {field:'schema', error:'invalid-schema'} | none | clientRuntimeProblems (js:726-888). | schema |
| descriptor#4 | R02.target | check | {field:'target', error:'invalid-target'} | none | clientRuntimeProblems (js:726-888). | target: CLIENT_RUNTIME_TARGETS |
| descriptor#5 | R02.profile | check | {field:'profile', error:'invalid-profile'} | none | clientRuntimeProblems (js:726-888). | profile |
| descriptor#6 | R02.entry | check | {field:'entry', error:'invalid-entry'} | none | clientRuntimeProblems (js:726-888). | entry |
| descriptor#7 | R03.workers | check | {field:'workers', error:'invalid-workers'} | none | clientRuntimeProblems (js:726-888). | workers absent or array |
| descriptor#8 | R03.each-worker | each | iterate workers with worker (input order) | none | clientRuntimeProblems (js:726-888). | workers is an array (iteration guard) |
| descriptor#9 | R04.host-local | delegate | delegate host-local to host-local when R04.host-local.present: each detail as {field:'host-local', error:<detail>} | none | clientRuntimeProblems (js:726-888). | host-local declared (delegation guard) |
| descriptor#10 | R05.local-state | check | {field:'local-state', error:'invalid-local-state'} | none | clientRuntimeProblems (js:726-888). | local-state |
| descriptor#11 | R06.operations | check | {field:'operations', error:'invalid-operations'} | none | clientRuntimeProblems (js:726-888). | operations is an array (also the iteration guard) |
| descriptor#12 | R06.each-operation | each | iterate operations with operation (input order) | none | clientRuntimeProblems (js:726-888). | operations is an array (also the iteration guard) |
| descriptor#13 | R09.update-set | check | {field:'operations', error:'update-operations-disagree'} | none | clientRuntimeProblems (js:726-888). | update operations agree |
| worker#1 | R03.worker | check | {field:'workers', error:'invalid-worker'} | current-element | One `workers` entry (js:750-761). | worker shape |
| worker#2 | R03.duplicate-worker-id | check | {field:'workers', error:'duplicate-worker-id'}; accumulate id → workerIds after the check | none | One `workers` entry (js:750-761). | worker id not seen before |
| host-local#1 | R04.host-local.keys | detail | detail `invalid-host-local-keys` | current-element | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-host-local-keys |
| host-local#2 | R04.host-local.schema | detail | detail `invalid-host-local-schema` | none | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-host-local-schema |
| host-local#3 | R04.host-local.app-id | detail | detail `invalid-app-id` | none | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-app-id |
| host-local#4 | R04.host-local.calls | detail | detail `invalid-calls` | none | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-calls: CLIENT_HOST_LOCAL_CALLS |
| host-local#5 | R04.host-local.storage-calls | detail | detail `storage-calls-need-storage-and-stores` | none | R04.host-local: clientHostLocalProblems (js:907-958). | storage-calls-need-storage-and-stores |
| host-local#6 | R04.host-local.storage.keys | detail | detail `invalid-storage` | none | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-storage |
| host-local#7 | R04.host-local.storage.class | detail | detail `storage-must-be-device-only-excluded-encrypted-erasable` | none | R04.host-local: clientHostLocalProblems (js:907-958). | storage-must-be-device-only-excluded-encrypted-erasable |
| host-local#8 | R04.host-local.storage.cap | detail | detail `limit-over-global-cap` | none | R04.host-local: clientHostLocalProblems (js:907-958). | limit-over-global-cap |
| host-local#9 | R04.host-local.storage.limits | detail | detail `invalid-storage` | none | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-storage |
| host-local#10 | R04.host-local.stores | detail | detail `invalid-stores` | none | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-stores |
| host-local#11 | R04.host-local.key-declarations | detail | detail `invalid-keys` | none | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-keys |
| host-local#12 | R04.host-local.save-needs-save | detail | detail `device-save-needs-save` | none | R04.host-local: clientHostLocalProblems (js:907-958). | device-save-needs-save |
| host-local#13 | R04.host-local.save.keys | detail | detail `invalid-save` | none | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-save |
| host-local#14 | R04.host-local.save.mime-includes | throw | **TypeError** at js:937 (outcome: exception) | whole-evaluation | R04.host-local: clientHostLocalProblems (js:907-958). | TypeError at js:937 |
| host-local#15 | R04.host-local.save.octet | detail | detail `octet-stream-needs-extensions` | none | R04.host-local: clientHostLocalProblems (js:907-958). | octet-stream-needs-extensions |
| host-local#16 | R04.host-local.save.extensions | detail | detail `save-extension-not-allowed` | none | R04.host-local: clientHostLocalProblems (js:907-958). | save-extension-not-allowed: UNSAFE_EXTENSIONS |
| host-local#17 | R04.host-local.save.cap | detail | detail `limit-over-global-cap` | none | R04.host-local: clientHostLocalProblems (js:907-958). | limit-over-global-cap |
| host-local#18 | R04.host-local.save.limits | detail | detail `invalid-save` | none | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-save |
| host-local#19 | R04.host-local.save.types | detail | detail `save-type-not-allowed` | none | R04.host-local: clientHostLocalProblems (js:907-958). | save-type-not-allowed: CLIENT_SAVE_TYPES |
| host-local#20 | R04.host-local.links-needs-links | detail | detail `device-open-link-needs-links` | none | R04.host-local: clientHostLocalProblems (js:907-958). | device-open-link-needs-links |
| host-local#21 | R04.host-local.links.keys | detail | detail `invalid-links` | none | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-links |
| host-local#22 | R04.host-local.links.cap | detail | detail `limit-over-global-cap` | none | R04.host-local: clientHostLocalProblems (js:907-958). | limit-over-global-cap |
| host-local#23 | R04.host-local.links.limits | detail | detail `invalid-links` | none | R04.host-local: clientHostLocalProblems (js:907-958). | invalid-links |
| host-local#24 | R04.host-local.links.public | detail | detail `internal-address-requires-lan-scope` | none | R04.host-local: clientHostLocalProblems (js:907-958). | internal-address-requires-lan-scope |
| host-local-key#1 | R04.host-local.key | detail | detail `invalid` | none | R04.host-local: one key declaration (js:929-930). | key declaration |
| link-target#1 | R04.host-local.links.target | detail | detail `invalid` | none | R04.host-local: validLinkTarget (js:287-299). | link target |
| link-query-param#1 | R04.host-local.links.query-param | detail | detail `invalid` | none | R04.host-local: one link query-params entry (js:296-297). | parameter name and rule |
| operation#1 | R06.generic-origin | check | {field:'operations', error:'generic-network-endpoint'} | current-element | One `operations` entry (js:784-882). | origin is not a pattern |
| operation#2 | R06.generic-path | check | {field:'operations', error:'generic-network-endpoint'} | current-element | One `operations` entry (js:784-882). | path is not parameters only, unless path-params constrains every parameter |
| operation#3 | R06.generic-routes | check | {field:'operations', error:'generic-network-endpoint'} | current-element | One `operations` entry (js:784-882). | no route is a parameter-only path without constraints |
| operation#4 | R06.transport.ssh | delegate | delegate (this subject) to ssh-operation when R06.transport.ssh.applies: first detail as {field:'operations', error:<detail>, selector when R06.transport.selector} | current-element | One `operations` entry (js:784-882). | endpoint transport is ssh / service is a name (selector attached) |
| operation#5 | R06.transport.https-update | delegate | delegate (this subject) to update-operation when R06.transport.https-update.applies: first detail as {field:'operations', error:<detail>, selector when R06.transport.selector} | current-element | One `operations` entry (js:784-882). | endpoint transport is https / service is a name (selector attached) |
| operation#6 | R06.transport.native-process | delegate | delegate (this subject) to agent-operation when R06.transport.native-process.applies: first detail as {field:'operations', error:<detail>, selector when R06.transport.selector} | current-element | One `operations` entry (js:784-882). | endpoint transport is native-process / service is a name (selector attached) |
| operation#7 | R07.scope | check | {field:'operations', error:'invalid-scope'} | current-element | One `operations` entry (js:784-882). | scope is absent or lan |
| operation#8 | R07.operation.keys | check | {field:'operations', error:'invalid-operation'} | current-element | One `operations` entry (js:784-882). | closed operation keys |
| operation#9 | R07.operation.capability | check | {field:'operations', error:'invalid-operation'} | current-element | One `operations` entry (js:784-882). | capability is a name |
| operation#10 | R07.operation.service | check | {field:'operations', error:'invalid-operation'} | current-element | One `operations` entry (js:784-882). | service is a name |
| operation#11 | R07.operation.operation | check | {field:'operations', error:'invalid-operation'} | current-element | One `operations` entry (js:784-882). | operation is a name |
| operation#12 | R07.operation.data-categories | check | {field:'operations', error:'invalid-operation'} | current-element | One `operations` entry (js:784-882). | data-categories |
| operation#13 | R07.operation.endpoint | check | {field:'operations', error:'invalid-operation'} | current-element | One `operations` entry (js:784-882). | endpoint is one of the declared forms |
| operation#14 | R09.artifact | check | {field:'operations', error:'invalid-operation'} | current-element | One `operations` entry (js:784-882). | artifact declaration |
| operation#15 | R09.redirect | check | {field:'operations', error:'invalid-operation'} | current-element | One `operations` entry (js:784-882). | redirect-origins |
| operation#16 | R07.operation.consent | check | {field:'operations', error:'invalid-operation'} | current-element | One `operations` entry (js:784-882). | consent is each-operation |
| operation#17 | R07.internal-address | check | {field:'operations', error:'internal-address-requires-lan-scope', selector} | current-element | One `operations` entry (js:784-882). | every host is public unless scope is lan |
| operation#18 | R08.disclosure | delegate | delegate disclosure to disclosure: one diagnostic {field:'operations', error:'invalid-disclosure', selector, details} | none | One `operations` entry (js:784-882). |  |
| operation#19 | R08.lan-addresses | check | {field:'operations', error:'lan-scope-requires-internal-addresses', selector} | none | One `operations` entry (js:784-882). | lan scope names internal hosts only |
| operation#20 | R08.duplicate-operation | check | {field:'operations', error:'duplicate-operation'}; accumulate selector → selectors after the check | none | One `operations` entry (js:784-882). | selector not seen before |
| operation#21 | R08.capability-not-requested | check | {field:'operations', error:'capability-not-requested', selector} | none | One `operations` entry (js:784-882). | capability requested |
| operation#22 | R08.service-origin-is-app-origin | check | {field:'operations', error:'service-origin-is-app-origin', selector} | none | One `operations` entry (js:784-882). | origin is not an app origin |
| operation#23 | R09.redirect.each | each | iterate redirect-origins with redirect-origin (input order) | none | One `operations` entry (js:784-882). | redirect-origins declared (iteration guard) |
| operation#24 | R09.redirect.read-only | check | {field:'operations', error:'redirects-require-read-only-fixed-query', selector} | none | One `operations` entry (js:784-882). | redirects need a read-only fixed-query endpoint |
| operation#25 | R09.browser-http-options | check | {field:'operations', error:'browser-operation-has-http-options', selector} | none | One `operations` entry (js:784-882). | no artifact or redirect on a browser, peer or nearby endpoint |
| operation#26 | R09.body | delegate | delegate (this subject) to body when R09.body.declared: first detail as {field:'operations', error:<detail>, selector} | none | One `operations` entry (js:784-882). | a body key is declared (delegation guard) |
| operation#27 | R09.body.host-local-storage | check | {field:'operations', error:'host-local-body-requires-storage', selector} | none | One `operations` entry (js:784-882). | a host-local body needs host-local storage |
| operation#28 | R09.artifact.read-only | check | {field:'operations', error:'artifact-requires-read-only-fixed-query', selector} | none | One `operations` entry (js:784-882). | artifact needs a read-only fixed-query endpoint |
| operation#29 | R09.generic-network-capability | check | {field:'operations', error:'generic-network-capability', selector} | none | One `operations` entry (js:784-882). | capability is not net/http-post |
| route#1 | R07.endpoint.routes.route | detail | detail `invalid` | none | R07.endpoint.routes: one route (js:454-478). | route shape |
| route-query-value#1 | R07.endpoint.routes.query-value | detail | detail `invalid` | none | R07.endpoint.routes: one query-values entry (js:472-477). | declared parameter with a string value up to 512 |
| route-generic#1 | R07.endpoint.routes.generic | detail | detail `generic` | none | R07.endpoint.routes: genericNetworkEndpoint on one route (js:451). | route is not an unconstrained parameter-only path |
| route-redirect#1 | R09.redirect.route-read-only | detail | detail `not-read-only` | none | R09.redirect / R09.artifact: endpointSupportsDeclaredRedirects on one route (js:563-566). | GET/HEAD and every query parameter fixed |
| path-param#1 | R07.endpoint.path-params.entry | detail | detail `invalid` | none | R07.endpoint.path-params: one path-params entry (js:282). | names a path parameter with a valid rule |
| param-rule#1 | R07.endpoint.path-params.rule | detail | detail `invalid` | none | R07.endpoint.path-params: validParamRule (js:272-278). | enum or charset rule |
| redirect-shape#1 | R09.redirect.origin | detail | detail `invalid` | none | R09.redirect: validRedirectOrigin on one redirect origin (js:248-250). | origin or https wildcard |
| redirect-origin#1 | R09.redirect.app-origin | check | {field:'operations', error:'redirect-origin-is-app-origin', selector} | none | R09.redirect: redirect-origin-is-app-origin for one redirect (js:855-859). | no app origin is this redirect origin or under its wildcard |
| peer-endpoint#1 | R07.endpoint.libp2p | detail | detail `invalid-peer-endpoint` | none | R07.endpoint.libp2p: clientPeerEndpointProblems with scope lan (js:350-372). | peer endpoint |
| peer-address#1 | R07.endpoint.libp2p.address | detail | detail `invalid` | none | R07.endpoint.libp2p: literalPeerAddress (js:326-340). | literal peer address naming the peer |
| nearby-endpoint#1 | R07.endpoint.nearby | detail | detail `invalid-nearby-endpoint` | none | R07.endpoint.nearby: clientNearbyEndpointProblems (js:383-396). | nearby endpoint |
| ssh-operation#1 | R06.transport.ssh.target | detail | detail `ssh-requires-desktop-target` | current-element | R06.transport.ssh: sshOperationProblem (js:1999-2011). | ssh-requires-desktop-target |
| ssh-operation#2 | R06.transport.ssh.scope | detail | detail `ssh-scope-is-per-host` | current-element | R06.transport.ssh: sshOperationProblem (js:1999-2011). | ssh-scope-is-per-host |
| ssh-operation#3 | R06.transport.ssh.http-options | detail | detail `ssh-operation-has-http-options` | current-element | R06.transport.ssh: sshOperationProblem (js:1999-2011). | ssh-operation-has-http-options |
| ssh-operation#4 | R06.transport.ssh.endpoint | delegate | delegate endpoint to ssh-endpoint: first detail as own detail | current-element | R06.transport.ssh: sshOperationProblem (js:1999-2011). |  |
| ssh-operation#5 | R06.transport.ssh.frequency | detail | detail `ssh-frequency-must-be-one-time` | current-element | R06.transport.ssh: sshOperationProblem (js:1999-2011). | ssh-frequency-must-be-one-time |
| ssh-operation#6 | R06.transport.ssh.agent-recipient | detail | detail `agent-launch-recipient-unconfirmed` | current-element | R06.transport.ssh: sshOperationProblem (js:1999-2011). | agent-launch-recipient-unconfirmed |
| ssh-endpoint#1 | R06.transport.ssh.endpoint.record | detail | detail `invalid-ssh-endpoint` | current-element | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-ssh-endpoint |
| ssh-endpoint#2 | R06.transport.ssh.endpoint.keys | detail | detail `invalid-ssh-endpoint` | current-element | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-ssh-endpoint: CLIENT_SSH_ACTIONS and SSH_ENDPOINT_KEYS |
| ssh-endpoint#3 | R06.transport.ssh.endpoint.host | detail | detail `invalid-ssh-host` | current-element | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-ssh-host |
| ssh-endpoint#4 | R06.transport.ssh.endpoint.fetch-timeout | detail | detail `invalid-ssh-timeout` | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-ssh-timeout |
| ssh-endpoint#5 | R06.transport.ssh.endpoint.exec-timeout | detail | detail `invalid-ssh-timeout` | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-ssh-timeout |
| ssh-endpoint#6 | R06.transport.ssh.endpoint.exec-response | detail | detail `invalid-ssh-response-limit` | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-ssh-response-limit |
| ssh-endpoint#7 | R06.transport.ssh.endpoint.commands | detail | detail `invalid-ssh-command` | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-ssh-command |
| ssh-endpoint#8 | R06.transport.ssh.command | delegate | delegate each of commands to ssh-command when R06.transport.ssh.endpoint.commands-ok: first detail as own detail | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | commands are checked one by one (delegation guard) |
| ssh-endpoint#9 | R06.transport.ssh.endpoint.duplicate-command | detail | detail `duplicate-ssh-command` | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | duplicate-ssh-command |
| ssh-endpoint#10 | R06.transport.ssh.endpoint.sftp-timeout | detail | detail `invalid-ssh-timeout` | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-ssh-timeout |
| ssh-endpoint#11 | R06.transport.ssh.endpoint.sftp-list | detail | detail `invalid-sftp-limit` | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-sftp-limit |
| ssh-endpoint#12 | R06.transport.ssh.endpoint.sftp-transfer | detail | detail `invalid-sftp-limit` | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-sftp-limit |
| ssh-endpoint#13 | R06.transport.ssh.endpoint.agents | detail | detail `invalid-ssh-agent` | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-ssh-agent |
| ssh-endpoint#14 | R06.transport.ssh.agent | delegate | delegate each of agents to ssh-agent when R06.transport.ssh.endpoint.agents-ok: first detail as own detail | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | agents are checked one by one (delegation guard) |
| ssh-endpoint#15 | R06.transport.ssh.endpoint.duplicate-agent | detail | detail `duplicate-ssh-agent` | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | duplicate-ssh-agent |
| ssh-endpoint#16 | R06.transport.ssh.endpoint.ports | detail | detail `invalid-ssh-ports` | none | R06.transport.ssh: clientSshEndpointProblems (js:1966-1996). | invalid-ssh-ports |
| ssh-command#1 | R06.transport.ssh.command.shape | detail | detail `invalid-ssh-command` | current-element | R06.transport.ssh: sshCommandProblem for one exec command (js:1932-1950). | invalid-ssh-command: keys, id, argv 1..64 |
| ssh-command#2 | R06.transport.ssh.command.program | detail | detail `invalid-ssh-command` | current-element | R06.transport.ssh: sshCommandProblem for one exec command (js:1932-1950). | invalid-ssh-command: argv[0] |
| ssh-command#3 | R06.transport.ssh.command.indirect | detail | detail `indirect-ssh-program` | current-element | R06.transport.ssh: sshCommandProblem for one exec command (js:1932-1950). | indirect-ssh-program: argv[0] base name |
| ssh-command#4 | R06.transport.ssh.command.args | detail | detail `invalid-ssh-command` | current-element | R06.transport.ssh: sshCommandProblem for one exec command (js:1932-1950). | invalid-ssh-command: literal or placeholder arguments |
| ssh-command#5 | R06.transport.ssh.command.unique-placeholders | detail | detail `invalid-ssh-command` | current-element | R06.transport.ssh: sshCommandProblem for one exec command (js:1932-1950). | invalid-ssh-command: unique placeholders |
| ssh-command#6 | R06.transport.ssh.command.constrained | detail | detail `unbounded-ssh-command` | current-element | R06.transport.ssh: sshCommandProblem for one exec command (js:1932-1950). | unbounded-ssh-command: rules iff placeholders |
| ssh-command#7 | R06.transport.ssh.command.arg-params | detail | detail `unbounded-ssh-command` | current-element | R06.transport.ssh: sshCommandProblem for one exec command (js:1932-1950). | unbounded-ssh-command: one valid rule per placeholder |
| ssh-agent#1 | R06.transport.ssh.agent.record | detail | detail `invalid-ssh-agent` | current-element | R06.transport.ssh: sshAgentProblem for one agent template (js:1954-1962). | invalid-ssh-agent: record |
| ssh-agent#2 | R06.transport.ssh.agent.keys | detail | detail `invalid-ssh-agent` | current-element | R06.transport.ssh: sshAgentProblem for one agent template (js:1954-1962). | invalid-ssh-agent: keys |
| ssh-agent#3 | R06.transport.ssh.agent.cwd | detail | detail `invalid-ssh-agent` | current-element | R06.transport.ssh: sshAgentProblem for one agent template (js:1954-1962). | invalid-ssh-agent: cwd |
| ssh-agent#4 | R06.transport.ssh.agent.shape | detail | detail `invalid-ssh-agent` | current-element | R06.transport.ssh: sshAgentProblem for one agent template (js:1954-1962). | invalid-ssh-agent: keys, id, argv 1..64 |
| ssh-agent#5 | R06.transport.ssh.agent.program | detail | detail `invalid-ssh-agent` | current-element | R06.transport.ssh: sshAgentProblem for one agent template (js:1954-1962). | invalid-ssh-agent: argv[0] |
| ssh-agent#6 | R06.transport.ssh.agent.indirect | detail | detail `indirect-ssh-program` | current-element | R06.transport.ssh: sshAgentProblem for one agent template (js:1954-1962). | indirect-ssh-program: argv[0] base name |
| ssh-agent#7 | R06.transport.ssh.agent.args | detail | detail `invalid-ssh-agent` | current-element | R06.transport.ssh: sshAgentProblem for one agent template (js:1954-1962). | invalid-ssh-agent: literal or placeholder arguments |
| ssh-agent#8 | R06.transport.ssh.agent.unique-placeholders | detail | detail `invalid-ssh-agent` | current-element | R06.transport.ssh: sshAgentProblem for one agent template (js:1954-1962). | invalid-ssh-agent: unique placeholders |
| ssh-agent#9 | R06.transport.ssh.agent.constrained | detail | detail `unbounded-ssh-command` | current-element | R06.transport.ssh: sshAgentProblem for one agent template (js:1954-1962). | unbounded-ssh-command: rules iff placeholders |
| ssh-agent#10 | R06.transport.ssh.agent.arg-params | detail | detail `unbounded-ssh-command` | current-element | R06.transport.ssh: sshAgentProblem for one agent template (js:1954-1962). | unbounded-ssh-command: one valid rule per placeholder |
| ssh-placeholder#1 | R06.transport.ssh.placeholder | detail | detail `unbounded` | none | R06.transport.ssh: one placeholder and its rule (js:1939-1941, 1946-1948). | placeholder has a valid rule |
| ssh-param-rule#1 | R06.transport.ssh.param-rule | detail | detail `invalid` | none | R06.transport.ssh: validSshParamRule (js:1925-1931). | enum of literals or charset rule |
| update-operation#1 | R06.transport.https-update.target | detail | detail `update-requires-desktop-target` | current-element | R06.transport.https-update: appUpdateOperationProblem (js:2544-2556). | update-requires-desktop-target |
| update-operation#2 | R06.transport.https-update.scope | detail | detail `update-scope-not-allowed` | current-element | R06.transport.https-update: appUpdateOperationProblem (js:2544-2556). | update-scope-not-allowed |
| update-operation#3 | R06.transport.https-update.page-options | detail | detail `update-operation-has-page-options` | current-element | R06.transport.https-update: appUpdateOperationProblem (js:2544-2556). | update-operation-has-page-options |
| update-operation#4 | R06.transport.https-update.endpoint | delegate | delegate endpoint to update-endpoint: first detail as own detail | current-element | R06.transport.https-update: appUpdateOperationProblem (js:2544-2556). |  |
| update-operation#5 | R06.transport.https-update.app-origin | detail | detail `service-origin-is-app-origin` | current-element | R06.transport.https-update: appUpdateOperationProblem (js:2544-2556). | service-origin-is-app-origin |
| update-operation#6 | R06.transport.https-update.frequency | detail | detail `update-frequency-must-be-one-time` | current-element | R06.transport.https-update: appUpdateOperationProblem (js:2544-2556). | update-frequency-must-be-one-time |
| update-endpoint#1 | R06.transport.https-update.endpoint.record | detail | detail `invalid-update-endpoint` | current-element | R06.transport.https-update: clientAppUpdateEndpointProblems (js:2516-2541). | invalid-update-endpoint |
| update-endpoint#2 | R06.transport.https-update.endpoint.keys | detail | detail `invalid-update-endpoint` | current-element | R06.transport.https-update: clientAppUpdateEndpointProblems (js:2516-2541). | invalid-update-endpoint: CLIENT_APP_UPDATE_ACTIONS and APP_UPDATE_ENDPOINT_KEYS |
| update-endpoint#3 | R06.transport.https-update.endpoint.manifest | detail | detail `invalid-update-manifest` | none | R06.transport.https-update: clientAppUpdateEndpointProblems (js:2516-2541). | invalid-update-manifest |
| update-endpoint#4 | R06.transport.https-update.endpoint.artifact-origin | detail | detail `invalid-update-artifact-origin` | none | R06.transport.https-update: clientAppUpdateEndpointProblems (js:2516-2541). | invalid-update-artifact-origin |
| update-endpoint#5 | R06.transport.https-update.endpoint.redirect-origins | detail | detail `invalid-update-redirect-origins` | none | R06.transport.https-update: clientAppUpdateEndpointProblems (js:2516-2541). | invalid-update-redirect-origins |
| update-endpoint#6 | R06.transport.https-update.endpoint.response-limit | detail | detail `invalid-update-response-limit` | none | R06.transport.https-update: clientAppUpdateEndpointProblems (js:2516-2541). | invalid-update-response-limit (APP_UPDATE_LIMITS js:2446-2449) |
| update-endpoint#7 | R06.transport.https-update.endpoint.timeout | detail | detail `invalid-update-timeout` | none | R06.transport.https-update: clientAppUpdateEndpointProblems (js:2516-2541). | invalid-update-timeout |
| update-endpoint#8 | R06.transport.https-update.endpoint.package-id | detail | detail `invalid-update-package-id` | none | R06.transport.https-update: clientAppUpdateEndpointProblems (js:2516-2541). | invalid-update-package-id |
| update-endpoint#9 | R06.transport.https-update.endpoint.platforms | detail | detail `invalid-update-platforms` | none | R06.transport.https-update: clientAppUpdateEndpointProblems (js:2516-2541). | invalid-update-platforms |
| update-endpoint#10 | R06.transport.https-update.endpoint.publisher-key | detail | detail `invalid-update-publisher-key` | none | R06.transport.https-update: clientAppUpdateEndpointProblems (js:2516-2541). | invalid-update-publisher-key |
| agent-operation#1 | R06.transport.native-process.target | detail | detail `agent-requires-desktop-target` | current-element | R06.transport.native-process: agentOperationProblem (js:2804-2817). | agent-requires-desktop-target |
| agent-operation#2 | R06.transport.native-process.scope | detail | detail `agent-scope-not-allowed` | current-element | R06.transport.native-process: agentOperationProblem (js:2804-2817). | agent-scope-not-allowed |
| agent-operation#3 | R06.transport.native-process.page-options | detail | detail `agent-operation-has-page-options` | current-element | R06.transport.native-process: agentOperationProblem (js:2804-2817). | agent-operation-has-page-options |
| agent-operation#4 | R06.transport.native-process.endpoint | delegate | delegate endpoint to agent-endpoint: first detail as own detail | current-element | R06.transport.native-process: agentOperationProblem (js:2804-2817). |  |
| agent-operation#5 | R06.transport.native-process.frequency | detail | detail `agent-frequency-must-be-one-time` | current-element | R06.transport.native-process: agentOperationProblem (js:2804-2817). | agent-frequency-must-be-one-time |
| agent-operation#6 | R06.transport.native-process.recipient | detail | detail `agent-recipient-unconfirmed` | current-element | R06.transport.native-process: agentOperationProblem (js:2804-2817). | agent-recipient-unconfirmed |
| agent-operation#7 | R06.transport.native-process.data-categories | detail | detail `agent-data-categories-incomplete` | current-element | R06.transport.native-process: agentOperationProblem (js:2804-2817). | agent-data-categories-incomplete: CLIENT_AGENT_DATA_CATEGORIES |
| agent-endpoint#1 | R06.transport.native-process.endpoint.record | detail | detail `invalid-agent-endpoint` | current-element | R06.transport.native-process: clientAgentEndpointProblems (js:2786-2800). | invalid-agent-endpoint |
| agent-endpoint#2 | R06.transport.native-process.endpoint.keys | detail | detail `invalid-agent-endpoint` | current-element | R06.transport.native-process: clientAgentEndpointProblems (js:2786-2800). | invalid-agent-endpoint: CLIENT_AGENT_ACTIONS and AGENT_ENDPOINT_KEYS |
| agent-endpoint#3 | R06.transport.native-process.endpoint.agents | detail | detail `invalid-agent` | none | R06.transport.native-process: clientAgentEndpointProblems (js:2786-2800). | invalid-agent |
| agent-endpoint#4 | R06.transport.native-process.template | delegate | delegate each of agents to agent-template when R06.transport.native-process.endpoint.agents-ok: first detail as own detail | none | R06.transport.native-process: clientAgentEndpointProblems (js:2786-2800). | agents are checked one by one (delegation guard) |
| agent-endpoint#5 | R06.transport.native-process.endpoint.duplicate-agent | detail | detail `duplicate-agent` | none | R06.transport.native-process: clientAgentEndpointProblems (js:2786-2800). | duplicate-agent |
| agent-endpoint#6 | R06.transport.native-process.endpoint.cwd-kinds | detail | detail `invalid-agent-cwd-kinds` | none | R06.transport.native-process: clientAgentEndpointProblems (js:2786-2800). | invalid-agent-cwd-kinds |
| agent-endpoint#7 | R06.transport.native-process.endpoint.limits | detail | detail `invalid-agent-limit` | none | R06.transport.native-process: clientAgentEndpointProblems (js:2786-2800). | invalid-agent-limit |
| agent-template#1 | R06.transport.native-process.template.keys | detail | detail `invalid-agent` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent: keys |
| agent-template#2 | R06.transport.native-process.template.prompt-input | detail | detail `invalid-agent` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent: AGENT_PROMPT_INPUTS |
| agent-template#3 | R06.transport.native-process.template.conversation-id | detail | detail `invalid-agent` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent: new-conversation-id |
| agent-template#4 | R06.transport.native-process.template.envelope | detail | detail `invalid-agent-stdin-envelope` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent-stdin-envelope |
| agent-template#5 | R06.transport.native-process.template.argv | detail | detail `invalid-agent` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent: argv |
| agent-template#6 | R06.transport.native-process.template.prompt-file | detail | detail `invalid-agent-prompt-file` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent-prompt-file |
| agent-template#7 | R06.transport.native-process.template.placeholders | detail | detail `unbounded-agent-argv` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | unbounded-agent-argv |
| agent-template#8 | R06.transport.native-process.template.conversation-once | detail | detail `invalid-agent` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent: one :conversation |
| agent-template#9 | R06.transport.native-process.template.command.shape | detail | detail `invalid-agent` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent: keys, id, argv 1..64 |
| agent-template#10 | R06.transport.native-process.template.command.program | detail | detail `invalid-agent` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent: argv[0] |
| agent-template#11 | R06.transport.native-process.template.command.indirect | detail | detail `indirect-agent-program` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | indirect-agent-program: argv[0] base name |
| agent-template#12 | R06.transport.native-process.template.command.args | detail | detail `invalid-agent` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent: literal or placeholder arguments |
| agent-template#13 | R06.transport.native-process.template.command.unique-placeholders | detail | detail `invalid-agent` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent: unique placeholders |
| agent-template#14 | R06.transport.native-process.template.command.constrained | detail | detail `invalid-agent` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent: rules iff placeholders |
| agent-template#15 | R06.transport.native-process.template.command.arg-params | detail | detail `invalid-agent` | current-element | R06.transport.native-process: agentTemplateProblem (js:2756-2783). | invalid-agent: one valid rule per placeholder |
| body#1 | R09.body.http-endpoint | detail | detail `body-declaration-requires-http-endpoint` | current-element | R09.body: bodyDeclarationProblem (js:962-978). | body-declaration-requires-http-endpoint |
| body#2 | R09.body.request-pair | detail | detail `invalid-body-declaration` | current-element | R09.body: bodyDeclarationProblem (js:962-978). | invalid-body-declaration |
| body#3 | R09.body.request-kind | detail | detail `invalid-body-declaration` | current-element | R09.body: bodyDeclarationProblem (js:962-978). | invalid-body-declaration |
| body#4 | R09.body.request-cap | detail | detail `bytes-limit-over-global-cap` | current-element | R09.body: bodyDeclarationProblem (js:962-978). | bytes-limit-over-global-cap |
| body#5 | R09.body.request-limit | detail | detail `invalid-body-declaration` | current-element | R09.body: bodyDeclarationProblem (js:962-978). | invalid-body-declaration |
| body#6 | R09.body.response-pair | detail | detail `invalid-body-declaration` | current-element | R09.body: bodyDeclarationProblem (js:962-978). | invalid-body-declaration |
| body#7 | R09.body.response-kind | detail | detail `invalid-body-declaration` | current-element | R09.body: bodyDeclarationProblem (js:962-978). | invalid-body-declaration |
| body#8 | R09.body.response-cap | detail | detail `bytes-limit-over-global-cap` | current-element | R09.body: bodyDeclarationProblem (js:962-978). | bytes-limit-over-global-cap |
| body#9 | R09.body.response-limit | detail | detail `invalid-body-declaration` | current-element | R09.body: bodyDeclarationProblem (js:962-978). | invalid-body-declaration |
| body#10 | R09.body.content-type | detail | detail `invalid-content-type` | current-element | R09.body: bodyDeclarationProblem (js:962-978). | invalid-content-type |
| body#11 | R09.body.timeout | detail | detail `invalid-timeout` | current-element | R09.body: bodyDeclarationProblem (js:962-978). | invalid-timeout |
| disclosure#1 | R08.disclosure.missing | detail | detail `missing-disclosure` | current-element | clientDisclosureProblems (js:168-202). | disclosure is a record |
| disclosure#2 | R08.disclosure.keys | detail | detail `invalid-disclosure-keys` | none | clientDisclosureProblems (js:168-202). | closed key set |
| disclosure#3 | R08.disclosure.note | detail | detail `invalid-note` | none | clientDisclosureProblems (js:168-202). | note is plain words (200) |
| disclosure#4 | R08.disclosure.note-pending | detail | detail `invalid-note` | none | clientDisclosureProblems (js:168-202). | pending requires a note |
| disclosure#5 | R08.disclosure.recipient | detail | detail `invalid-recipient` | none | clientDisclosureProblems (js:168-202). | recipient is plain words (120) |
| disclosure#6 | R08.disclosure.country-status | detail | detail `invalid-country-status` | none | clientDisclosureProblems (js:168-202). | countryStatus value |
| disclosure#7 | R08.disclosure.country-pending | detail | detail `invalid-country` | none | clientDisclosureProblems (js:168-202). | pending country is null |
| disclosure#8 | R08.disclosure.confirm-condition | detail | detail `invalid-confirm-condition` | none | clientDisclosureProblems (js:168-202). | pending confirmCondition |
| disclosure#9 | R08.disclosure.country | detail | detail `invalid-country` | none | clientDisclosureProblems (js:168-202). | country code |
| disclosure#10 | R08.disclosure.data | detail | detail `invalid-data` | none | clientDisclosureProblems (js:168-202). | data is a plain list (80) |
| disclosure#11 | R08.disclosure.special-care | detail | detail `invalid-special-care` | none | clientDisclosureProblems (js:168-202). | special-care is boolean |
| disclosure#12 | R08.disclosure.special-care-kinds | detail | detail `invalid-special-care-kinds` | none | clientDisclosureProblems (js:168-202). | special-care-kinds |
| disclosure#13 | R08.disclosure.purpose | detail | detail `invalid-purpose` | none | clientDisclosureProblems (js:168-202). | purpose is plain words (120) |
| disclosure#14 | R08.disclosure.frequency | detail | detail `invalid-frequency` | none | clientDisclosureProblems (js:168-202). | frequency value |
| disclosure#15 | R08.disclosure.withdrawal | detail | detail `invalid-withdrawal` | none | clientDisclosureProblems (js:168-202). | withdrawal when required |
| disclosure#16 | R08.disclosure.country-name | detail | detail `invalid-country-name` | none | clientDisclosureProblems (js:168-202). | country-name when foreign |
| disclosure#17 | R08.disclosure.foreign-info-url | detail | detail `invalid-foreign-info-url` | none | clientDisclosureProblems (js:168-202). | foreign-info-url is an https URL in canonical form |

## 2. 規則 → D 入力

| 規則 ID | 読む束縛（subject/引数） | 読む派生定数 |
|---|---|---|
| R01.shape | descriptor/subjectType | — |
| R02.keys | descriptor/keys | — |
| R02.schema | descriptor/schema | — |
| R02.target | descriptor/target | CLIENT_RUNTIME_TARGETS |
| R02.profile | descriptor/profile | — |
| R02.entry | descriptor/entry | — |
| R03.workers | descriptor/workersType | — |
| R03.each-worker | descriptor/workersType | — |
| R04.host-local | descriptor/keys | — |
| R05.local-state | descriptor/localStateAdapter<br>descriptor/localStateKeys<br>descriptor/localStateSchemaJson<br>descriptor/localStateVersionNum<br>descriptor/localStateVersionType | — |
| R06.operations | descriptor/operationsType | — |
| R06.each-operation | descriptor/operationsType | — |
| R09.update-set | descriptor/operationsType<br>descriptor/updateKeysItems<br>descriptor/updatePackagesItems<br>descriptor/updatePlatformsItems | — |
| R03.worker | worker/entry<br>worker/idJson<br>worker/keys<br>worker/protocolJson | — |
| R03.duplicate-worker-id | worker/id<br>worker/priorIdsList | — |
| R04.host-local.keys | host-local/keys | — |
| R04.host-local.schema | host-local/schema | — |
| R04.host-local.app-id | host-local/appId | — |
| R04.host-local.calls | host-local/callsItems | CLIENT_HOST_LOCAL_CALLS |
| R04.host-local.storage-calls | host-local/callsItems<br>host-local/keys | — |
| R04.host-local.storage.keys | host-local/keys<br>host-local/storageKeys | — |
| R04.host-local.storage.class | host-local/keys<br>host-local/storageAtRest<br>host-local/storageBackup<br>host-local/storageClass<br>host-local/storageErasableBool<br>host-local/storageKeys | — |
| R04.host-local.storage.cap | host-local/keys<br>host-local/maxEntriesInt<br>host-local/maxValueBytesInt<br>host-local/quotaBytesInt<br>host-local/storageAtRest<br>host-local/storageBackup<br>host-local/storageClass<br>host-local/storageErasableBool<br>host-local/storageKeys | — |
| R04.host-local.storage.limits | host-local/keys<br>host-local/maxEntriesInt<br>host-local/maxValueBytesInt<br>host-local/quotaBytesInt<br>host-local/storageAtRest<br>host-local/storageBackup<br>host-local/storageClass<br>host-local/storageErasableBool<br>host-local/storageKeys | — |
| R04.host-local.stores | host-local/keys<br>host-local/storesItems | — |
| R04.host-local.key-declarations | host-local/keyDeclarationsItems<br>host-local/keyDeclarationsValid<br>host-local/keyIdsItems<br>host-local/keys | — |
| R04.host-local.save-needs-save | host-local/callsItems<br>host-local/keys | — |
| R04.host-local.save.keys | host-local/keys<br>host-local/saveKeys | — |
| R04.host-local.save.mime-includes | host-local/keys<br>host-local/mimeTypesIncludesType<br>host-local/mimeTypesType<br>host-local/saveKeys | — |
| R04.host-local.save.octet | host-local/keys<br>host-local/mimeTypesItems<br>host-local/mimeTypesString<br>host-local/mimeTypesType<br>host-local/saveKeys | — |
| R04.host-local.save.extensions | host-local/extensionsItems<br>host-local/keys<br>host-local/mimeTypesItems<br>host-local/mimeTypesString<br>host-local/mimeTypesType<br>host-local/saveKeys | UNSAFE_EXTENSIONS |
| R04.host-local.save.cap | host-local/extensionsItems<br>host-local/keys<br>host-local/mimeTypesItems<br>host-local/mimeTypesString<br>host-local/mimeTypesType<br>host-local/saveKeys<br>host-local/saveMaxBytesInt | UNSAFE_EXTENSIONS |
| R04.host-local.save.limits | host-local/extensionsItems<br>host-local/keys<br>host-local/mimeTypesItems<br>host-local/mimeTypesString<br>host-local/mimeTypesType<br>host-local/saveKeys<br>host-local/saveMaxBytesInt | UNSAFE_EXTENSIONS |
| R04.host-local.save.types | host-local/extensionsItems<br>host-local/keys<br>host-local/mimeTypesItems<br>host-local/mimeTypesString<br>host-local/mimeTypesType<br>host-local/saveKeys<br>host-local/saveMaxBytesInt | CLIENT_SAVE_TYPES<br>UNSAFE_EXTENSIONS |
| R04.host-local.links-needs-links | host-local/callsItems<br>host-local/keys | — |
| R04.host-local.links.keys | host-local/keys<br>host-local/linksKeys | — |
| R04.host-local.links.cap | host-local/keys<br>host-local/linksKeys<br>host-local/maxUrlLengthInt | — |
| R04.host-local.links.limits | host-local/keys<br>host-local/linksKeys<br>host-local/maxUrlLengthInt<br>host-local/targetsCanonicalItems<br>host-local/targetsValid | — |
| R04.host-local.links.public | host-local/keys<br>host-local/linksKeys<br>host-local/maxUrlLengthInt<br>host-local/targetOriginsItems<br>host-local/targetsCanonicalItems<br>host-local/targetsValid | — |
| R04.host-local.key | host-local-key/idJson<br>host-local-key/keys<br>host-local-key/type<br>host-local-key/useItems | — |
| R04.host-local.links.target | link-target/keys<br>link-target/origin<br>link-target/originUrlOrigin<br>link-target/path<br>link-target/pathAndParamKeys<br>link-target/pathParamsKeys<br>link-target/pathParamsType<br>link-target/pathParamsValid<br>link-target/queryParamsKeys<br>link-target/queryParamsType<br>link-target/queryParamsValid | — |
| R04.host-local.links.query-param | link-query-param/keyJson<br>link-query-param/ruleValid | — |
| R06.generic-origin | operation/endpointType<br>operation/origin<br>operation/subjectType | — |
| R06.generic-path | operation/endpointType<br>operation/path<br>operation/pathAndParamKeys<br>operation/pathParamsType<br>operation/subjectType | — |
| R06.generic-routes | operation/endpointType<br>operation/routesGenericFreeValid<br>operation/subjectType | — |
| R06.transport.ssh | operation/endpointType<br>operation/serviceJson<br>operation/subjectType<br>operation/transport | — |
| R06.transport.https-update | operation/endpointType<br>operation/serviceJson<br>operation/subjectType<br>operation/transport | — |
| R06.transport.native-process | operation/endpointType<br>operation/serviceJson<br>operation/subjectType<br>operation/transport | — |
| R07.scope | operation/keys<br>operation/scope<br>operation/subjectType | — |
| R07.operation.keys | operation/keys | — |
| R07.operation.capability | operation/capabilityJson | — |
| R07.operation.service | operation/serviceJson | — |
| R07.operation.operation | operation/operationJson | — |
| R07.operation.data-categories | operation/dataCategoriesItems | — |
| R07.operation.endpoint | operation/agentEndpointValid<br>operation/browserAction<br>operation/browserActionJson<br>operation/endpointKeys<br>operation/method<br>operation/nearbyValid<br>operation/origin<br>operation/originUrlHostname<br>operation/originUrlOrigin<br>operation/path<br>operation/pathParamsKeys<br>operation/pathParamsType<br>operation/pathParamsValid<br>operation/peerValid<br>operation/recipient<br>operation/routesCanonicalItems<br>operation/routesValid<br>operation/sshEndpointValid<br>operation/transport<br>operation/updateEndpointValid | ENDPOINT_METHODS<br>BROWSER_PUSH_ACTIONS |
| R09.artifact | operation/artifactDelivery<br>operation/artifactKeys<br>operation/artifactMaxBytesInt<br>operation/artifactRevision<br>operation/artifactSha256<br>operation/keys | — |
| R09.redirect | operation/keys<br>operation/redirectItems<br>operation/redirectShapeValid | — |
| R07.operation.consent | operation/consent | — |
| R07.internal-address | operation/addressesItems<br>operation/listenAddress<br>operation/origin<br>operation/redirectItems<br>operation/scope | — |
| R08.disclosure | — | — |
| R08.lan-addresses | operation/addressesItems<br>operation/listenAddress<br>operation/origin<br>operation/originType<br>operation/redirectItems<br>operation/scope | — |
| R08.duplicate-operation | operation/priorSelectorsList<br>operation/selector | — |
| R08.capability-not-requested | operation/capability<br>operation/requestedList | — |
| R08.service-origin-is-app-origin | operation/appOriginsList<br>operation/origin | — |
| R09.redirect.each | operation/keys | — |
| R09.redirect.read-only | operation/method<br>operation/redirectItems<br>operation/routesRedirectValid<br>operation/routesType | — |
| R09.browser-http-options | operation/endpointKeys<br>operation/keys<br>operation/transport | — |
| R09.body | operation/keys | BODY_KEYS |
| R09.body.host-local-storage | operation/keys<br>operation/requestBody<br>operation/responseBody<br>operation/rootHostLocalStorageType | BODY_KEYS |
| R09.artifact.read-only | operation/keys<br>operation/method<br>operation/routesRedirectValid<br>operation/routesType | — |
| R09.generic-network-capability | operation/capability | — |
| R07.endpoint.routes.route | route/keys<br>route/method<br>route/path<br>route/pathParamsKeys<br>route/pathParamsType<br>route/pathParamsValid<br>route/pathPrefix<br>route/queryParamsItems<br>route/queryValuesType<br>route/queryValuesValid<br>route/subjectType | ENDPOINT_METHODS |
| R07.endpoint.routes.query-value | route-query-value/keyInQueryParams<br>route-query-value/keyJson<br>route-query-value/value | — |
| R07.endpoint.routes.generic | route-generic/path<br>route-generic/pathAndParamKeys<br>route-generic/pathParamsType<br>route-generic/subjectType | — |
| R09.redirect.route-read-only | route-redirect/method<br>route-redirect/queryParamsAndValueKeys | — |
| R07.endpoint.path-params.entry | path-param/keyInPath<br>path-param/ruleValid | — |
| R07.endpoint.path-params.rule | param-rule/charsetKey<br>param-rule/enumItems<br>param-rule/keys<br>param-rule/maxLengthInt<br>param-rule/minLengthInt | PATH_PARAM_CHARSETS |
| R09.redirect.origin | redirect-shape/origin<br>redirect-shape/originUrlOrigin | — |
| R09.redirect.app-origin | redirect-origin/declaredAndAppOriginUrls<br>redirect-origin/declaredAndAppOrigins | — |
| R07.endpoint.libp2p | peer-endpoint/action<br>peer-endpoint/actionJson<br>peer-endpoint/addressesItems<br>peer-endpoint/addressesValid<br>peer-endpoint/allowReadBackType<br>peer-endpoint/keys<br>peer-endpoint/listenAddress<br>peer-endpoint/maxRequestBytesInt<br>peer-endpoint/maxResponseBytesInt<br>peer-endpoint/maxTransferBytesInt<br>peer-endpoint/peerId<br>peer-endpoint/protocol<br>peer-endpoint/receiveMsInt<br>peer-endpoint/scopeKeys<br>peer-endpoint/snapshotCid<br>peer-endpoint/timeoutMsInt<br>peer-endpoint/transport | — |
| R07.endpoint.libp2p.address | peer-address/addressAndPeer | — |
| R07.endpoint.nearby | nearby-endpoint/action<br>nearby-endpoint/bearersItems<br>nearby-endpoint/keys<br>nearby-endpoint/maxRequestBytesInt<br>nearby-endpoint/maxResponseBytesInt<br>nearby-endpoint/timeoutMsInt<br>nearby-endpoint/transport | NEARBY_ACTIONS<br>NEARBY_BEARERS |
| R06.transport.ssh.target | ssh-operation/target | — |
| R06.transport.ssh.scope | ssh-operation/keys | — |
| R06.transport.ssh.http-options | ssh-operation/keys | BODY_KEYS |
| R06.transport.ssh.endpoint | — | — |
| R06.transport.ssh.frequency | ssh-operation/disclosureType<br>ssh-operation/frequency | — |
| R06.transport.ssh.agent-recipient | ssh-operation/countryStatus<br>ssh-operation/disclosureType<br>ssh-operation/endpointAction | — |
| R06.transport.ssh.endpoint.record | ssh-endpoint/subjectType<br>ssh-endpoint/transport | — |
| R06.transport.ssh.endpoint.keys | ssh-endpoint/action<br>ssh-endpoint/keys | CLIENT_SSH_ACTIONS<br>SSH_ENDPOINT_KEYS |
| R06.transport.ssh.endpoint.host | ssh-endpoint/host | — |
| R06.transport.ssh.endpoint.fetch-timeout | ssh-endpoint/action<br>ssh-endpoint/timeoutMsInt | — |
| R06.transport.ssh.endpoint.exec-timeout | ssh-endpoint/action<br>ssh-endpoint/timeoutMsInt | — |
| R06.transport.ssh.endpoint.exec-response | ssh-endpoint/action<br>ssh-endpoint/maxResponseBytesInt | — |
| R06.transport.ssh.endpoint.commands | ssh-endpoint/action<br>ssh-endpoint/commandsItems | — |
| R06.transport.ssh.command | ssh-endpoint/action<br>ssh-endpoint/commandsItems | — |
| R06.transport.ssh.endpoint.duplicate-command | ssh-endpoint/action<br>ssh-endpoint/commandIdsItems<br>ssh-endpoint/commandsItems | — |
| R06.transport.ssh.endpoint.sftp-timeout | ssh-endpoint/action<br>ssh-endpoint/timeoutMsInt | SFTP_ACTIONS |
| R06.transport.ssh.endpoint.sftp-list | ssh-endpoint/action<br>ssh-endpoint/maxEntriesInt | — |
| R06.transport.ssh.endpoint.sftp-transfer | ssh-endpoint/action<br>ssh-endpoint/maxFilesInt<br>ssh-endpoint/maxTotalBytesInt | SFTP_ACTIONS |
| R06.transport.ssh.endpoint.agents | ssh-endpoint/action<br>ssh-endpoint/agentsItems | — |
| R06.transport.ssh.agent | ssh-endpoint/action<br>ssh-endpoint/agentsItems | — |
| R06.transport.ssh.endpoint.duplicate-agent | ssh-endpoint/action<br>ssh-endpoint/agentIdsItems<br>ssh-endpoint/agentsItems | — |
| R06.transport.ssh.endpoint.ports | ssh-endpoint/action<br>ssh-endpoint/portsItems | — |
| R06.transport.ssh.command.shape | ssh-command/argvItems<br>ssh-command/argvType<br>ssh-command/idString<br>ssh-command/keys | — |
| R06.transport.ssh.command.program | ssh-command/argv0 | — |
| R06.transport.ssh.command.indirect | ssh-command/argv0 | SSH_INDIRECT_PROGRAMS |
| R06.transport.ssh.command.args | ssh-command/argvItems | — |
| R06.transport.ssh.command.unique-placeholders | ssh-command/argvItems | — |
| R06.transport.ssh.command.constrained | ssh-command/argvItems<br>ssh-command/keys | — |
| R06.transport.ssh.command.arg-params | ssh-command/argParamsCountNum<br>ssh-command/argParamsType<br>ssh-command/keys<br>ssh-command/placeholderCountNum<br>ssh-command/placeholdersValid | — |
| R06.transport.ssh.agent.record | ssh-agent/subjectType | — |
| R06.transport.ssh.agent.keys | ssh-agent/keys | — |
| R06.transport.ssh.agent.cwd | ssh-agent/cwd<br>ssh-agent/keys | — |
| R06.transport.ssh.agent.shape | ssh-agent/argvItems<br>ssh-agent/argvType<br>ssh-agent/idString | — |
| R06.transport.ssh.agent.program | ssh-agent/argv0 | — |
| R06.transport.ssh.agent.indirect | ssh-agent/argv0 | SSH_INDIRECT_PROGRAMS |
| R06.transport.ssh.agent.args | ssh-agent/argvItems | — |
| R06.transport.ssh.agent.unique-placeholders | ssh-agent/argvItems | — |
| R06.transport.ssh.agent.constrained | ssh-agent/argvItems<br>ssh-agent/keys | — |
| R06.transport.ssh.agent.arg-params | ssh-agent/argParamsCountNum<br>ssh-agent/argParamsType<br>ssh-agent/keys<br>ssh-agent/placeholderCountNum<br>ssh-agent/placeholdersValid | — |
| R06.transport.ssh.placeholder | ssh-placeholder/arg<br>ssh-placeholder/ruleType<br>ssh-placeholder/ruleValid | — |
| R06.transport.ssh.param-rule | ssh-param-rule/charsetKey<br>ssh-param-rule/enumItems<br>ssh-param-rule/keys<br>ssh-param-rule/maxLengthInt<br>ssh-param-rule/minLengthInt | PATH_PARAM_CHARSETS |
| R06.transport.https-update.target | update-operation/target | — |
| R06.transport.https-update.scope | update-operation/keys | — |
| R06.transport.https-update.page-options | update-operation/keys | BODY_KEYS |
| R06.transport.https-update.endpoint | — | — |
| R06.transport.https-update.app-origin | update-operation/artifactOriginAndAppOrigins<br>update-operation/endpointAction<br>update-operation/manifestAndAppOrigins<br>update-operation/redirectsAndAppOrigins | — |
| R06.transport.https-update.frequency | update-operation/disclosureType<br>update-operation/frequency | — |
| R06.transport.https-update.endpoint.record | update-endpoint/subjectType<br>update-endpoint/transport | — |
| R06.transport.https-update.endpoint.keys | update-endpoint/action<br>update-endpoint/keys | CLIENT_APP_UPDATE_ACTIONS<br>APP_UPDATE_ENDPOINT_KEYS |
| R06.transport.https-update.endpoint.manifest | update-endpoint/action<br>update-endpoint/manifest | — |
| R06.transport.https-update.endpoint.artifact-origin | update-endpoint/action<br>update-endpoint/artifactOrigin<br>update-endpoint/artifactPathPrefix<br>update-endpoint/artifactUrl | — |
| R06.transport.https-update.endpoint.redirect-origins | update-endpoint/redirectItems | — |
| R06.transport.https-update.endpoint.response-limit | update-endpoint/action<br>update-endpoint/maxResponseBytesInt | — |
| R06.transport.https-update.endpoint.timeout | update-endpoint/action<br>update-endpoint/timeoutMsInt | — |
| R06.transport.https-update.endpoint.package-id | update-endpoint/packageId | — |
| R06.transport.https-update.endpoint.platforms | update-endpoint/platformsItems | APP_UPDATE_PLATFORMS |
| R06.transport.https-update.endpoint.publisher-key | update-endpoint/publisherKeyFormat<br>update-endpoint/publisherKeyKeys<br>update-endpoint/publisherKeyStatus<br>update-endpoint/publisherPublicKey | — |
| R06.transport.native-process.target | agent-operation/target | — |
| R06.transport.native-process.scope | agent-operation/keys | — |
| R06.transport.native-process.page-options | agent-operation/keys | BODY_KEYS |
| R06.transport.native-process.endpoint | — | — |
| R06.transport.native-process.frequency | agent-operation/disclosureType<br>agent-operation/frequency | — |
| R06.transport.native-process.recipient | agent-operation/countryStatus<br>agent-operation/disclosureType | — |
| R06.transport.native-process.data-categories | agent-operation/dataCategoriesItems<br>agent-operation/endpointAction | CLIENT_AGENT_DATA_CATEGORIES |
| R06.transport.native-process.endpoint.record | agent-endpoint/subjectType<br>agent-endpoint/transport | — |
| R06.transport.native-process.endpoint.keys | agent-endpoint/action<br>agent-endpoint/keys | CLIENT_AGENT_ACTIONS<br>AGENT_ENDPOINT_KEYS |
| R06.transport.native-process.endpoint.agents | agent-endpoint/agentsItems | — |
| R06.transport.native-process.template | agent-endpoint/agentsItems | — |
| R06.transport.native-process.endpoint.duplicate-agent | agent-endpoint/agentIdsItems<br>agent-endpoint/agentsItems | — |
| R06.transport.native-process.endpoint.cwd-kinds | agent-endpoint/cwdKindsItems | AGENT_CWD_KINDS |
| R06.transport.native-process.endpoint.limits | agent-endpoint/action<br>agent-endpoint/maxOutputBytesInt<br>agent-endpoint/maxPromptBytesInt<br>agent-endpoint/timeoutMsInt | — |
| R06.transport.native-process.template.keys | agent-template/action<br>agent-template/keys<br>agent-template/promptInput | — |
| R06.transport.native-process.template.prompt-input | agent-template/action<br>agent-template/promptInput | AGENT_PROMPT_INPUTS |
| R06.transport.native-process.template.conversation-id | agent-template/action<br>agent-template/keys<br>agent-template/newConversationId | AGENT_NEW_CONVERSATION_IDS |
| R06.transport.native-process.template.envelope | agent-template/action<br>agent-template/envelopeCanonical<br>agent-template/envelopeType<br>agent-template/promptInput | — |
| R06.transport.native-process.template.argv | agent-template/argvType | — |
| R06.transport.native-process.template.prompt-file | agent-template/action<br>agent-template/argvItems<br>agent-template/promptInput | — |
| R06.transport.native-process.template.placeholders | agent-template/action<br>agent-template/argvItems<br>agent-template/keys | — |
| R06.transport.native-process.template.conversation-once | agent-template/action<br>agent-template/argvItems<br>agent-template/keys | — |
| R06.transport.native-process.template.command.shape | agent-template/argvItems<br>agent-template/idString | — |
| R06.transport.native-process.template.command.program | agent-template/argv0 | — |
| R06.transport.native-process.template.command.indirect | agent-template/argv0 | SSH_INDIRECT_PROGRAMS |
| R06.transport.native-process.template.command.args | agent-template/argvItems | — |
| R06.transport.native-process.template.command.unique-placeholders | agent-template/argvItems | — |
| R06.transport.native-process.template.command.constrained | agent-template/action<br>agent-template/argvItems<br>agent-template/keys | — |
| R06.transport.native-process.template.command.arg-params | agent-template/action<br>agent-template/argvItems<br>agent-template/keys | — |
| R09.body.http-endpoint | body/endpointKeys<br>body/endpointOriginType<br>body/endpointType<br>body/keys | — |
| R09.body.request-pair | body/keys | — |
| R09.body.request-kind | body/keys<br>body/requestBody | — |
| R09.body.request-cap | body/keys<br>body/maxRequestBytesInt<br>body/requestBody | — |
| R09.body.request-limit | body/keys<br>body/maxRequestBytesInt<br>body/requestBody | — |
| R09.body.response-pair | body/keys | — |
| R09.body.response-kind | body/keys<br>body/responseBody | — |
| R09.body.response-cap | body/keys<br>body/maxResponseBytesInt<br>body/responseBody | — |
| R09.body.response-limit | body/keys<br>body/maxResponseBytesInt<br>body/responseBody | — |
| R09.body.content-type | body/contentType<br>body/keys | — |
| R09.body.timeout | body/keys<br>body/timeoutMsInt | — |
| R08.disclosure.missing | disclosure/subjectType | — |
| R08.disclosure.keys | disclosure/country<br>disclosure/countryStatus<br>disclosure/frequency<br>disclosure/keys<br>disclosure/specialCareBool | — |
| R08.disclosure.note | disclosure/keys<br>disclosure/noteJson | — |
| R08.disclosure.note-pending | disclosure/countryStatus<br>disclosure/noteJson | — |
| R08.disclosure.recipient | disclosure/recipientJson | — |
| R08.disclosure.country-status | disclosure/countryStatus<br>disclosure/keys | — |
| R08.disclosure.country-pending | disclosure/countryStatus<br>disclosure/countryType | — |
| R08.disclosure.confirm-condition | disclosure/confirmConditionJson<br>disclosure/countryStatus | — |
| R08.disclosure.country | disclosure/country<br>disclosure/countryStatus | — |
| R08.disclosure.data | disclosure/dataItems | — |
| R08.disclosure.special-care | disclosure/specialCareType | — |
| R08.disclosure.special-care-kinds | disclosure/specialCareBool<br>disclosure/specialCareKindsItems | — |
| R08.disclosure.purpose | disclosure/purposeJson | — |
| R08.disclosure.frequency | disclosure/frequency | — |
| R08.disclosure.withdrawal | disclosure/frequency<br>disclosure/keys<br>disclosure/withdrawalJson | — |
| R08.disclosure.country-name | disclosure/country<br>disclosure/countryNameJson<br>disclosure/countryStatus | — |
| R08.disclosure.foreign-info-url | disclosure/country<br>disclosure/countryStatus<br>disclosure/foreignInfoUrl<br>disclosure/foreignInfoUrlHref<br>disclosure/foreignInfoUrlPassword<br>disclosure/foreignInfoUrlProtocol<br>disclosure/foreignInfoUrlUsername | — |

## 3. D 入力 → 規則

### 3.1 派生定数

| 定数 | 根拠（規則本文に書く形） | 使う規則 |
|---|---|---|
| BODY_KEYS | js:14 の定数 BODY_KEYS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R09.body<br>R09.body.host-local-storage<br>R06.transport.ssh.http-options<br>R06.transport.https-update.page-options<br>R06.transport.native-process.page-options |
| CLIENT_RUNTIME_TARGETS | js:1874 の定数 CLIENT_RUNTIME_TARGETS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R02.target |
| ENDPOINT_METHODS | js:241 の定数 ENDPOINT_METHODS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R07.operation.endpoint<br>R07.endpoint.routes.route |
| BROWSER_PUSH_ACTIONS | js:8 の定数 BROWSER_PUSH_ACTIONS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R07.operation.endpoint |
| PATH_PARAM_CHARSETS | js:270 の定数 PATH_PARAM_CHARSETS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R07.endpoint.path-params.rule<br>R06.transport.ssh.param-rule |
| NEARBY_ACTIONS | js:380 の定数 NEARBY_ACTIONS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R07.endpoint.nearby |
| NEARBY_BEARERS | js:381 の定数 NEARBY_BEARERS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R07.endpoint.nearby |
| CLIENT_HOST_LOCAL_CALLS | js:893-899 の定数 CLIENT_HOST_LOCAL_CALLS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R04.host-local.calls |
| CLIENT_SAVE_TYPES | js:38-46 の定数 CLIENT_SAVE_TYPES と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R04.host-local.save.types |
| UNSAFE_EXTENSIONS | js:48-53 の定数 UNSAFE_EXTENSIONS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R04.host-local.save.extensions<br>R04.host-local.save.cap<br>R04.host-local.save.limits<br>R04.host-local.save.types |
| CLIENT_SSH_ACTIONS | js:1876 の定数 CLIENT_SSH_ACTIONS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.ssh.endpoint.keys |
| SSH_ENDPOINT_KEYS | js:1889-1898 の定数 SSH_ENDPOINT_KEYS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.ssh.endpoint.keys |
| SFTP_ACTIONS | js:1899 の定数 SFTP_ACTIONS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.ssh.endpoint.sftp-timeout<br>R06.transport.ssh.endpoint.sftp-transfer |
| SSH_INDIRECT_PROGRAMS | js:1908-1910 の定数 SSH_INDIRECT_PROGRAMS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.ssh.command.indirect<br>R06.transport.ssh.agent.indirect<br>R06.transport.native-process.template.command.indirect |
| CLIENT_APP_UPDATE_ACTIONS | js:2437 の定数 CLIENT_APP_UPDATE_ACTIONS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.https-update.endpoint.keys |
| APP_UPDATE_ENDPOINT_KEYS | js:2442-2445 の定数 APP_UPDATE_ENDPOINT_KEYS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.https-update.endpoint.keys |
| APP_UPDATE_PLATFORMS | js:2453 の定数 APP_UPDATE_PLATFORMS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.https-update.endpoint.platforms |
| CLIENT_AGENT_ACTIONS | js:2673 の定数 CLIENT_AGENT_ACTIONS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.native-process.endpoint.keys |
| CLIENT_AGENT_DATA_CATEGORIES | js:2678-2682 の定数 CLIENT_AGENT_DATA_CATEGORIES と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.native-process.data-categories |
| AGENT_ENDPOINT_KEYS | js:2683-2687 の定数 AGENT_ENDPOINT_KEYS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.native-process.endpoint.keys |
| AGENT_CWD_KINDS | js:2688 の定数 AGENT_CWD_KINDS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.native-process.endpoint.cwd-kinds |
| AGENT_PROMPT_INPUTS | js:2701 の定数 AGENT_PROMPT_INPUTS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.native-process.template.prompt-input |
| AGENT_NEW_CONVERSATION_IDS | js:2707 の定数 AGENT_NEW_CONVERSATION_IDS と同一（生成物 derived/lists.json、sha256 f10221294710766012029f0abd2e94818010fb8fe2cecdfa5cdc265871abe052） | R06.transport.native-process.template.conversation-id |

### 3.2 束縛（入力 JSON の射影）

| subject/引数 | 射影 | 読む規則 |
|---|---|---|
| descriptor/subjectType | subject.· as type | R01.shape |
| descriptor/keys | subject.· as keys | R02.keys<br>R04.host-local |
| descriptor/schema | subject.schema as string | R02.schema |
| descriptor/target | subject.target as string | R02.target |
| descriptor/profile | subject.profile as string | R02.profile |
| descriptor/entry | subject.entry as string | R02.entry |
| descriptor/workersType | subject.workers as type | R03.workers<br>R03.each-worker |
| descriptor/localStateKeys | subject.local-state as keys | R05.local-state |
| descriptor/localStateAdapter | subject.local-state.adapter as string | R05.local-state |
| descriptor/localStateSchemaJson | subject.local-state.schema as json | R05.local-state |
| descriptor/localStateVersionType | subject.local-state.version as type | R05.local-state |
| descriptor/localStateVersionNum | subject.local-state.version as number | R05.local-state |
| descriptor/operationsType | subject.operations as type | R06.operations<br>R06.each-operation<br>R09.update-set |
| descriptor/updatePackagesItems | subject.operations as set-items (where={"path":["endpoint","transport"],"equals":"https"}, field=["endpoint","package-id"]) | R09.update-set |
| descriptor/updateKeysItems | subject.operations as canonical-items (where={"path":["endpoint","transport"],"equals":"https"}, field=["endpoint","publisher-key"]) | R09.update-set |
| descriptor/updatePlatformsItems | subject.operations as canonical-items (where={"path":["endpoint","transport"],"equals":"https"}, field=["endpoint","platforms"]) | R09.update-set |
| worker/keys | subject.· as keys | R03.worker |
| worker/idJson | subject.id as json | R03.worker |
| worker/id | subject.id as string | R03.duplicate-worker-id |
| worker/entry | subject.entry as string | R03.worker |
| worker/protocolJson | subject.protocol as json | R03.worker |
| worker/priorIdsList | accumulator.workerIds as list | R03.duplicate-worker-id |
| host-local/keys | subject.· as keys | R04.host-local.keys<br>R04.host-local.storage-calls<br>R04.host-local.storage.keys<br>R04.host-local.storage.class<br>R04.host-local.storage.cap<br>R04.host-local.storage.limits<br>R04.host-local.stores<br>R04.host-local.key-declarations<br>R04.host-local.save-needs-save<br>R04.host-local.save.keys<br>R04.host-local.save.mime-includes<br>R04.host-local.save.octet<br>R04.host-local.save.extensions<br>R04.host-local.save.cap<br>R04.host-local.save.limits<br>R04.host-local.save.types<br>R04.host-local.links-needs-links<br>R04.host-local.links.keys<br>R04.host-local.links.cap<br>R04.host-local.links.limits<br>R04.host-local.links.public |
| host-local/schema | subject.schema as string | R04.host-local.schema |
| host-local/appId | subject.app-id as string | R04.host-local.app-id |
| host-local/callsItems | subject.calls as items | R04.host-local.calls<br>R04.host-local.storage-calls<br>R04.host-local.save-needs-save<br>R04.host-local.links-needs-links |
| host-local/storageKeys | subject.storage as keys | R04.host-local.storage.keys<br>R04.host-local.storage.class<br>R04.host-local.storage.cap<br>R04.host-local.storage.limits |
| host-local/storageClass | subject.storage.class as string | R04.host-local.storage.class<br>R04.host-local.storage.cap<br>R04.host-local.storage.limits |
| host-local/storageBackup | subject.storage.backup as string | R04.host-local.storage.class<br>R04.host-local.storage.cap<br>R04.host-local.storage.limits |
| host-local/storageAtRest | subject.storage.at-rest as string | R04.host-local.storage.class<br>R04.host-local.storage.cap<br>R04.host-local.storage.limits |
| host-local/storageErasableBool | subject.storage.erasable as boolean | R04.host-local.storage.class<br>R04.host-local.storage.cap<br>R04.host-local.storage.limits |
| host-local/quotaBytesInt | subject.storage.quota-bytes as integer | R04.host-local.storage.cap<br>R04.host-local.storage.limits |
| host-local/maxValueBytesInt | subject.storage.max-value-bytes as integer | R04.host-local.storage.cap<br>R04.host-local.storage.limits |
| host-local/maxEntriesInt | subject.storage.max-entries as integer | R04.host-local.storage.cap<br>R04.host-local.storage.limits |
| host-local/storesItems | subject.stores as items | R04.host-local.stores |
| host-local/keyDeclarationsItems | subject.keys as items | R04.host-local.key-declarations |
| host-local/keyDeclarationsValid | evaluate host-local-key over elements of subject.keys | R04.host-local.key-declarations |
| host-local/keyIdsItems | subject.keys as set-items (field=["id"]) | R04.host-local.key-declarations |
| host-local/saveKeys | subject.save as keys | R04.host-local.save.keys<br>R04.host-local.save.mime-includes<br>R04.host-local.save.octet<br>R04.host-local.save.extensions<br>R04.host-local.save.cap<br>R04.host-local.save.limits<br>R04.host-local.save.types |
| host-local/mimeTypesType | subject.save.mime-types as type | R04.host-local.save.mime-includes<br>R04.host-local.save.octet<br>R04.host-local.save.extensions<br>R04.host-local.save.cap<br>R04.host-local.save.limits<br>R04.host-local.save.types |
| host-local/mimeTypesIncludesType | subject.save.mime-types.includes as type | R04.host-local.save.mime-includes |
| host-local/mimeTypesItems | subject.save.mime-types as items | R04.host-local.save.octet<br>R04.host-local.save.extensions<br>R04.host-local.save.cap<br>R04.host-local.save.limits<br>R04.host-local.save.types |
| host-local/mimeTypesString | subject.save.mime-types as string | R04.host-local.save.octet<br>R04.host-local.save.extensions<br>R04.host-local.save.cap<br>R04.host-local.save.limits<br>R04.host-local.save.types |
| host-local/extensionsItems | subject.save.octet-stream-extensions as items | R04.host-local.save.extensions<br>R04.host-local.save.cap<br>R04.host-local.save.limits<br>R04.host-local.save.types |
| host-local/saveMaxBytesInt | subject.save.max-bytes as integer | R04.host-local.save.cap<br>R04.host-local.save.limits<br>R04.host-local.save.types |
| host-local/linksKeys | subject.links as keys | R04.host-local.links.keys<br>R04.host-local.links.cap<br>R04.host-local.links.limits<br>R04.host-local.links.public |
| host-local/maxUrlLengthInt | subject.links.max-url-length as integer | R04.host-local.links.cap<br>R04.host-local.links.limits<br>R04.host-local.links.public |
| host-local/targetsCanonicalItems | subject.links.targets as canonical-items | R04.host-local.links.limits<br>R04.host-local.links.public |
| host-local/targetsValid | evaluate link-target over elements of subject.links.targets | R04.host-local.links.limits<br>R04.host-local.links.public |
| host-local/targetOriginsItems | subject.links.targets as items (field=["origin"]) | R04.host-local.links.public |
| host-local-key/keys | subject.· as keys | R04.host-local.key |
| host-local-key/idJson | subject.id as json | R04.host-local.key |
| host-local-key/type | subject.type as string | R04.host-local.key |
| host-local-key/useItems | subject.use as items | R04.host-local.key |
| link-target/keys | subject.· as keys | R04.host-local.links.target |
| link-target/origin | subject.origin as string | R04.host-local.links.target |
| link-target/originUrlOrigin | subject.origin as url (component=origin) | R04.host-local.links.target |
| link-target/path | subject.path as string | R04.host-local.links.target |
| link-target/pathParamsType | subject.path-params as type | R04.host-local.links.target |
| link-target/pathParamsKeys | subject.path-params as keys | R04.host-local.links.target |
| link-target/pathParamsValid | evaluate path-param over entries of subject.path-params | R04.host-local.links.target |
| link-target/pathAndParamKeys | concat(subject.path as string, subject.path-params as keys) | R04.host-local.links.target |
| link-target/queryParamsType | subject.query-params as type | R04.host-local.links.target |
| link-target/queryParamsKeys | subject.query-params as keys | R04.host-local.links.target |
| link-target/queryParamsValid | evaluate link-query-param over entries of subject.query-params | R04.host-local.links.target |
| link-query-param/keyJson | subject.key as json | R04.host-local.links.query-param |
| link-query-param/ruleValid | evaluate param-rule over value of subject.value | R04.host-local.links.query-param |
| operation/subjectType | subject.· as type | R06.generic-origin<br>R06.generic-path<br>R06.generic-routes<br>R06.transport.ssh<br>R06.transport.https-update<br>R06.transport.native-process<br>R07.scope |
| operation/keys | subject.· as keys | R07.scope<br>R07.operation.keys<br>R09.artifact<br>R09.redirect<br>R09.redirect.each<br>R09.browser-http-options<br>R09.body<br>R09.body.host-local-storage<br>R09.artifact.read-only |
| operation/endpointType | subject.endpoint as type | R06.generic-origin<br>R06.generic-path<br>R06.generic-routes<br>R06.transport.ssh<br>R06.transport.https-update<br>R06.transport.native-process |
| operation/endpointKeys | subject.endpoint as keys | R07.operation.endpoint<br>R09.browser-http-options |
| operation/transport | subject.endpoint.transport as string | R06.transport.ssh<br>R06.transport.https-update<br>R06.transport.native-process<br>R07.operation.endpoint<br>R09.browser-http-options |
| operation/origin | subject.endpoint.origin as string | R06.generic-origin<br>R07.operation.endpoint<br>R07.internal-address<br>R08.lan-addresses<br>R08.service-origin-is-app-origin |
| operation/originType | subject.endpoint.origin as type | R08.lan-addresses |
| operation/originUrlOrigin | subject.endpoint.origin as url (component=origin) | R07.operation.endpoint |
| operation/originUrlHostname | subject.endpoint.origin as url (component=hostname) | R07.operation.endpoint |
| operation/path | subject.endpoint.path as string | R06.generic-path<br>R07.operation.endpoint |
| operation/method | subject.endpoint.method as string | R07.operation.endpoint<br>R09.redirect.read-only<br>R09.artifact.read-only |
| operation/pathParamsType | subject.endpoint.path-params as type | R06.generic-path<br>R07.operation.endpoint |
| operation/pathParamsKeys | subject.endpoint.path-params as keys | R07.operation.endpoint |
| operation/pathParamsValid | evaluate path-param over entries of subject.endpoint.path-params | R07.operation.endpoint |
| operation/pathAndParamKeys | concat(subject.endpoint.path as string, subject.endpoint.path-params as keys) | R06.generic-path |
| operation/routesType | subject.endpoint.routes as type | R09.redirect.read-only<br>R09.artifact.read-only |
| operation/routesCanonicalItems | subject.endpoint.routes as canonical-items | R07.operation.endpoint |
| operation/routesValid | evaluate route over elements of subject.endpoint.routes | R07.operation.endpoint |
| operation/routesGenericFreeValid | evaluate route-generic over elements of subject.endpoint.routes | R06.generic-routes |
| operation/routesRedirectValid | evaluate route-redirect over elements of subject.endpoint.routes | R09.redirect.read-only<br>R09.artifact.read-only |
| operation/browserActionJson | subject.endpoint.browser-action as json | R07.operation.endpoint |
| operation/browserAction | subject.endpoint.browser-action as string | R07.operation.endpoint |
| operation/recipient | subject.endpoint.recipient as string | R07.operation.endpoint |
| operation/scope | subject.scope as string | R07.scope<br>R07.internal-address<br>R08.lan-addresses |
| operation/capability | subject.capability as string | R08.capability-not-requested<br>R09.generic-network-capability |
| operation/capabilityJson | subject.capability as json | R07.operation.capability |
| operation/serviceJson | subject.service as json | R06.transport.ssh<br>R06.transport.https-update<br>R06.transport.native-process<br>R07.operation.service |
| operation/operationJson | subject.operation as json | R07.operation.operation |
| operation/dataCategoriesItems | subject.data-categories as items | R07.operation.data-categories |
| operation/consent | subject.consent as string | R07.operation.consent |
| operation/selector | selector | R08.duplicate-operation |
| operation/requestedList | config.requested as list | R08.capability-not-requested |
| operation/appOriginsList | config.origins as nonempty-string-list | R08.service-origin-is-app-origin |
| operation/priorSelectorsList | accumulator.selectors as list | R08.duplicate-operation |
| operation/peerValid | evaluate peer-endpoint over value of subject.endpoint | R07.operation.endpoint |
| operation/nearbyValid | evaluate nearby-endpoint over value of subject.endpoint | R07.operation.endpoint |
| operation/sshEndpointValid | evaluate ssh-endpoint over value of subject.endpoint | R07.operation.endpoint |
| operation/updateEndpointValid | evaluate update-endpoint over value of subject.endpoint | R07.operation.endpoint |
| operation/agentEndpointValid | evaluate agent-endpoint over value of subject.endpoint | R07.operation.endpoint |
| operation/artifactKeys | subject.artifact as keys | R09.artifact |
| operation/artifactDelivery | subject.artifact.delivery as string | R09.artifact |
| operation/artifactRevision | subject.artifact.revision as string | R09.artifact |
| operation/artifactSha256 | subject.artifact.sha256 as string | R09.artifact |
| operation/artifactMaxBytesInt | subject.artifact.max-bytes as integer | R09.artifact |
| operation/redirectItems | subject.redirect-origins as items | R09.redirect<br>R07.internal-address<br>R08.lan-addresses<br>R09.redirect.read-only |
| operation/redirectShapeValid | evaluate redirect-shape over elements of subject.redirect-origins | R09.redirect |
| operation/addressesItems | subject.endpoint.addresses as items | R07.internal-address<br>R08.lan-addresses |
| operation/listenAddress | subject.endpoint.scope.listen-address as string | R07.internal-address<br>R08.lan-addresses |
| operation/requestBody | subject.request-body as string | R09.body.host-local-storage |
| operation/responseBody | subject.response-body as string | R09.body.host-local-storage |
| operation/rootHostLocalStorageType | root.host-local.storage as type | R09.body.host-local-storage |
| route/subjectType | subject.· as type | R07.endpoint.routes.route |
| route/keys | subject.· as keys | R07.endpoint.routes.route |
| route/pathParamsType | subject.path-params as type | R07.endpoint.routes.route |
| route/pathParamsKeys | subject.path-params as keys | R07.endpoint.routes.route |
| route/pathParamsValid | evaluate path-param over entries of subject.path-params | R07.endpoint.routes.route |
| route/method | subject.method as string | R07.endpoint.routes.route |
| route/path | subject.path as string | R07.endpoint.routes.route |
| route/pathPrefix | subject.path-prefix as string | R07.endpoint.routes.route |
| route/queryParamsItems | subject.query-params as items | R07.endpoint.routes.route |
| route/queryValuesType | subject.query-values as type | R07.endpoint.routes.route |
| route/queryValuesValid | evaluate route-query-value over entries of subject.query-values | R07.endpoint.routes.route |
| route-query-value/keyJson | subject.key as json | R07.endpoint.routes.query-value |
| route-query-value/keyInQueryParams | concat(subject.key as json, parent.query-params as items) | R07.endpoint.routes.query-value |
| route-query-value/value | subject.value as string | R07.endpoint.routes.query-value |
| route-generic/subjectType | subject.· as type | R07.endpoint.routes.generic |
| route-generic/path | subject.path as string | R07.endpoint.routes.generic |
| route-generic/pathParamsType | subject.path-params as type | R07.endpoint.routes.generic |
| route-generic/pathAndParamKeys | concat(subject.path as string, subject.path-params as keys) | R07.endpoint.routes.generic |
| route-redirect/method | subject.method as string | R09.redirect.route-read-only |
| route-redirect/queryParamsAndValueKeys | concat(subject.query-params as items, subject.query-values as keys) | R09.redirect.route-read-only |
| path-param/keyInPath | concat(subject.key as json, parent.path as string) | R07.endpoint.path-params.entry |
| path-param/ruleValid | evaluate param-rule over value of subject.value | R07.endpoint.path-params.entry |
| param-rule/keys | subject.· as keys | R07.endpoint.path-params.rule |
| param-rule/enumItems | subject.enum as items | R07.endpoint.path-params.rule |
| param-rule/charsetKey | subject.charset as to-string (throwsAt=js:275) | R07.endpoint.path-params.rule |
| param-rule/minLengthInt | subject.min-length as integer | R07.endpoint.path-params.rule |
| param-rule/maxLengthInt | subject.max-length as integer | R07.endpoint.path-params.rule |
| redirect-shape/origin | subject.· as string | R09.redirect.origin |
| redirect-shape/originUrlOrigin | subject.· as url (component=origin) | R09.redirect.origin |
| redirect-origin/declaredAndAppOrigins | concat(subject.· as json, config.origins as items (filter=nonempty-string)) | R09.redirect.app-origin |
| redirect-origin/declaredAndAppOriginUrls | concat(subject.· as json, config.origins as url-items (filter=nonempty-string, components=["protocol","port","hostname"])) | R09.redirect.app-origin |
| redirect-origin/selector | selector(parent) | (selector of emitted diagnostics) |
| peer-endpoint/keys | subject.· as keys | R07.endpoint.libp2p |
| peer-endpoint/transport | subject.transport as string | R07.endpoint.libp2p |
| peer-endpoint/peerId | subject.peer-id as string | R07.endpoint.libp2p |
| peer-endpoint/addressesItems | subject.addresses as items | R07.endpoint.libp2p |
| peer-endpoint/addressesValid | evaluate peer-address over elements of subject.addresses | R07.endpoint.libp2p |
| peer-endpoint/protocol | subject.protocol as string | R07.endpoint.libp2p |
| peer-endpoint/actionJson | subject.action as json | R07.endpoint.libp2p |
| peer-endpoint/action | subject.action as string | R07.endpoint.libp2p |
| peer-endpoint/scopeKeys | subject.scope as keys | R07.endpoint.libp2p |
| peer-endpoint/snapshotCid | subject.scope.snapshot-cid as string | R07.endpoint.libp2p |
| peer-endpoint/maxTransferBytesInt | subject.scope.max-transfer-bytes as integer | R07.endpoint.libp2p |
| peer-endpoint/allowReadBackType | subject.scope.allow-read-back as type | R07.endpoint.libp2p |
| peer-endpoint/listenAddress | subject.scope.listen-address as string | R07.endpoint.libp2p |
| peer-endpoint/receiveMsInt | subject.scope.receive-ms as integer | R07.endpoint.libp2p |
| peer-endpoint/maxRequestBytesInt | subject.max-request-bytes as integer | R07.endpoint.libp2p |
| peer-endpoint/maxResponseBytesInt | subject.max-response-bytes as integer | R07.endpoint.libp2p |
| peer-endpoint/timeoutMsInt | subject.timeout-ms as integer | R07.endpoint.libp2p |
| peer-address/addressAndPeer | concat(subject.· as string, parent.peer-id as string) | R07.endpoint.libp2p.address |
| nearby-endpoint/keys | subject.· as keys | R07.endpoint.nearby |
| nearby-endpoint/transport | subject.transport as string | R07.endpoint.nearby |
| nearby-endpoint/action | subject.action as string | R07.endpoint.nearby |
| nearby-endpoint/bearersItems | subject.bearers as items | R07.endpoint.nearby |
| nearby-endpoint/maxRequestBytesInt | subject.max-request-bytes as integer | R07.endpoint.nearby |
| nearby-endpoint/maxResponseBytesInt | subject.max-response-bytes as integer | R07.endpoint.nearby |
| nearby-endpoint/timeoutMsInt | subject.timeout-ms as integer | R07.endpoint.nearby |
| ssh-operation/target | root.target as string | R06.transport.ssh.target |
| ssh-operation/keys | subject.· as keys | R06.transport.ssh.scope<br>R06.transport.ssh.http-options |
| ssh-operation/disclosureType | subject.disclosure as type | R06.transport.ssh.frequency<br>R06.transport.ssh.agent-recipient |
| ssh-operation/frequency | subject.disclosure.frequency as string | R06.transport.ssh.frequency |
| ssh-operation/endpointAction | subject.endpoint.action as string | R06.transport.ssh.agent-recipient |
| ssh-operation/countryStatus | subject.disclosure.countryStatus as string | R06.transport.ssh.agent-recipient |
| ssh-endpoint/subjectType | subject.· as type | R06.transport.ssh.endpoint.record |
| ssh-endpoint/transport | subject.transport as string | R06.transport.ssh.endpoint.record |
| ssh-endpoint/action | subject.action as string | R06.transport.ssh.endpoint.keys<br>R06.transport.ssh.endpoint.fetch-timeout<br>R06.transport.ssh.endpoint.exec-timeout<br>R06.transport.ssh.endpoint.exec-response<br>R06.transport.ssh.endpoint.commands<br>R06.transport.ssh.command<br>R06.transport.ssh.endpoint.duplicate-command<br>R06.transport.ssh.endpoint.sftp-timeout<br>R06.transport.ssh.endpoint.sftp-list<br>R06.transport.ssh.endpoint.sftp-transfer<br>R06.transport.ssh.endpoint.agents<br>R06.transport.ssh.agent<br>R06.transport.ssh.endpoint.duplicate-agent<br>R06.transport.ssh.endpoint.ports |
| ssh-endpoint/keys | subject.· as keys | R06.transport.ssh.endpoint.keys |
| ssh-endpoint/host | subject.host as string | R06.transport.ssh.endpoint.host |
| ssh-endpoint/timeoutMsInt | subject.timeout-ms as integer | R06.transport.ssh.endpoint.fetch-timeout<br>R06.transport.ssh.endpoint.exec-timeout<br>R06.transport.ssh.endpoint.sftp-timeout |
| ssh-endpoint/maxResponseBytesInt | subject.max-response-bytes as integer | R06.transport.ssh.endpoint.exec-response |
| ssh-endpoint/commandsItems | subject.commands as items | R06.transport.ssh.endpoint.commands<br>R06.transport.ssh.command<br>R06.transport.ssh.endpoint.duplicate-command |
| ssh-endpoint/commandIdsItems | subject.commands as set-items (field=["id"]) | R06.transport.ssh.endpoint.duplicate-command |
| ssh-endpoint/maxEntriesInt | subject.max-entries as integer | R06.transport.ssh.endpoint.sftp-list |
| ssh-endpoint/maxFilesInt | subject.max-files as integer | R06.transport.ssh.endpoint.sftp-transfer |
| ssh-endpoint/maxTotalBytesInt | subject.max-total-bytes as integer | R06.transport.ssh.endpoint.sftp-transfer |
| ssh-endpoint/agentsItems | subject.agents as items | R06.transport.ssh.endpoint.agents<br>R06.transport.ssh.agent<br>R06.transport.ssh.endpoint.duplicate-agent |
| ssh-endpoint/agentIdsItems | subject.agents as set-items (field=["id"]) | R06.transport.ssh.endpoint.duplicate-agent |
| ssh-endpoint/portsItems | subject.target-ports as items | R06.transport.ssh.endpoint.ports |
| ssh-command/keys | subject.· as keys | R06.transport.ssh.command.shape<br>R06.transport.ssh.command.constrained<br>R06.transport.ssh.command.arg-params |
| ssh-command/idString | subject.id as to-string (throwsAt=js:1934) | R06.transport.ssh.command.shape |
| ssh-command/argvType | subject.argv as type | R06.transport.ssh.command.shape |
| ssh-command/argvItems | subject.argv as items | R06.transport.ssh.command.shape<br>R06.transport.ssh.command.args<br>R06.transport.ssh.command.unique-placeholders<br>R06.transport.ssh.command.constrained |
| ssh-command/argv0 | subject.argv as string (index=0) | R06.transport.ssh.command.program<br>R06.transport.ssh.command.indirect |
| ssh-command/argParamsType | subject.arg-params as type | R06.transport.ssh.command.arg-params |
| ssh-command/argParamsCountNum | subject.arg-params as count | R06.transport.ssh.command.arg-params |
| ssh-command/placeholderCountNum | subject.argv as count (skip=1, matching=^":[A-Za-z][A-Za-z0-9_]*"$) | R06.transport.ssh.command.arg-params |
| ssh-command/placeholdersValid | evaluate ssh-placeholder over elements of subject.argv | R06.transport.ssh.command.arg-params |
| ssh-agent/subjectType | subject.· as type | R06.transport.ssh.agent.record |
| ssh-agent/keys | subject.· as keys | R06.transport.ssh.agent.keys<br>R06.transport.ssh.agent.cwd<br>R06.transport.ssh.agent.constrained<br>R06.transport.ssh.agent.arg-params |
| ssh-agent/cwd | subject.cwd as string | R06.transport.ssh.agent.cwd |
| ssh-agent/idString | subject.id as to-string (throwsAt=js:1934) | R06.transport.ssh.agent.shape |
| ssh-agent/argvType | subject.argv as type | R06.transport.ssh.agent.shape |
| ssh-agent/argvItems | subject.argv as items (append=["cwd"]) | R06.transport.ssh.agent.shape<br>R06.transport.ssh.agent.args<br>R06.transport.ssh.agent.unique-placeholders<br>R06.transport.ssh.agent.constrained |
| ssh-agent/argv0 | subject.argv as string (append=["cwd"], index=0) | R06.transport.ssh.agent.program<br>R06.transport.ssh.agent.indirect |
| ssh-agent/argParamsType | subject.arg-params as type | R06.transport.ssh.agent.arg-params |
| ssh-agent/argParamsCountNum | subject.arg-params as count | R06.transport.ssh.agent.arg-params |
| ssh-agent/placeholderCountNum | subject.argv as count (append=["cwd"], skip=1, matching=^":[A-Za-z][A-Za-z0-9_]*"$) | R06.transport.ssh.agent.arg-params |
| ssh-agent/placeholdersValid | evaluate ssh-placeholder over elements of subject.argv | R06.transport.ssh.agent.arg-params |
| ssh-placeholder/arg | subject.· as string | R06.transport.ssh.placeholder |
| ssh-placeholder/name | subject.· as string (capture=^:([A-Za-z][A-Za-z0-9_]*)$) | (path segment / accumulator) |
| ssh-placeholder/ruleType | parent.arg-params.{name} as type | R06.transport.ssh.placeholder |
| ssh-placeholder/ruleValid | evaluate ssh-param-rule over value of parent.arg-params.{name} | R06.transport.ssh.placeholder |
| ssh-param-rule/keys | subject.· as keys | R06.transport.ssh.param-rule |
| ssh-param-rule/enumItems | subject.enum as items | R06.transport.ssh.param-rule |
| ssh-param-rule/charsetKey | subject.charset as to-string (throwsAt=js:275) | R06.transport.ssh.param-rule |
| ssh-param-rule/minLengthInt | subject.min-length as integer | R06.transport.ssh.param-rule |
| ssh-param-rule/maxLengthInt | subject.max-length as integer | R06.transport.ssh.param-rule |
| update-operation/target | root.target as string | R06.transport.https-update.target |
| update-operation/keys | subject.· as keys | R06.transport.https-update.scope<br>R06.transport.https-update.page-options |
| update-operation/disclosureType | subject.disclosure as type | R06.transport.https-update.frequency |
| update-operation/frequency | subject.disclosure.frequency as string | R06.transport.https-update.frequency |
| update-operation/endpointAction | subject.endpoint.action as string | R06.transport.https-update.app-origin |
| update-operation/redirectsAndAppOrigins | concat(subject.endpoint.redirect-origins as items, config.origins as items (filter=nonempty-string)) | R06.transport.https-update.app-origin |
| update-operation/manifestAndAppOrigins | concat(subject.endpoint.manifest as json, config.origins as items (filter=nonempty-string)) | R06.transport.https-update.app-origin |
| update-operation/artifactOriginAndAppOrigins | concat(subject.endpoint.artifact-origin as json, config.origins as items (filter=nonempty-string)) | R06.transport.https-update.app-origin |
| update-endpoint/subjectType | subject.· as type | R06.transport.https-update.endpoint.record |
| update-endpoint/transport | subject.transport as string | R06.transport.https-update.endpoint.record |
| update-endpoint/action | subject.action as string | R06.transport.https-update.endpoint.keys<br>R06.transport.https-update.endpoint.manifest<br>R06.transport.https-update.endpoint.artifact-origin<br>R06.transport.https-update.endpoint.response-limit<br>R06.transport.https-update.endpoint.timeout |
| update-endpoint/keys | subject.· as keys | R06.transport.https-update.endpoint.keys |
| update-endpoint/manifest | subject.manifest as string | R06.transport.https-update.endpoint.manifest |
| update-endpoint/artifactOrigin | subject.artifact-origin as string | R06.transport.https-update.endpoint.artifact-origin |
| update-endpoint/artifactPathPrefix | subject.artifact-path-prefix as string | R06.transport.https-update.endpoint.artifact-origin |
| update-endpoint/artifactUrl | concat(subject.artifact-origin as string, subject.artifact-path-prefix as string) | R06.transport.https-update.endpoint.artifact-origin |
| update-endpoint/redirectItems | subject.redirect-origins as items | R06.transport.https-update.endpoint.redirect-origins |
| update-endpoint/maxResponseBytesInt | subject.max-response-bytes as integer | R06.transport.https-update.endpoint.response-limit |
| update-endpoint/timeoutMsInt | subject.timeout-ms as integer | R06.transport.https-update.endpoint.timeout |
| update-endpoint/packageId | subject.package-id as string | R06.transport.https-update.endpoint.package-id |
| update-endpoint/platformsItems | subject.platforms as items | R06.transport.https-update.endpoint.platforms |
| update-endpoint/publisherKeyKeys | subject.publisher-key as keys | R06.transport.https-update.endpoint.publisher-key |
| update-endpoint/publisherKeyFormat | subject.publisher-key.format as string | R06.transport.https-update.endpoint.publisher-key |
| update-endpoint/publisherKeyStatus | subject.publisher-key.status as string | R06.transport.https-update.endpoint.publisher-key |
| update-endpoint/publisherPublicKey | subject.publisher-key.public-key as string | R06.transport.https-update.endpoint.publisher-key |
| agent-operation/target | root.target as string | R06.transport.native-process.target |
| agent-operation/keys | subject.· as keys | R06.transport.native-process.scope<br>R06.transport.native-process.page-options |
| agent-operation/disclosureType | subject.disclosure as type | R06.transport.native-process.frequency<br>R06.transport.native-process.recipient |
| agent-operation/frequency | subject.disclosure.frequency as string | R06.transport.native-process.frequency |
| agent-operation/countryStatus | subject.disclosure.countryStatus as string | R06.transport.native-process.recipient |
| agent-operation/endpointAction | subject.endpoint.action as string | R06.transport.native-process.data-categories |
| agent-operation/dataCategoriesItems | subject.data-categories as items | R06.transport.native-process.data-categories |
| agent-endpoint/subjectType | subject.· as type | R06.transport.native-process.endpoint.record |
| agent-endpoint/transport | subject.transport as string | R06.transport.native-process.endpoint.record |
| agent-endpoint/action | subject.action as string | R06.transport.native-process.endpoint.keys<br>R06.transport.native-process.endpoint.limits |
| agent-endpoint/keys | subject.· as keys | R06.transport.native-process.endpoint.keys |
| agent-endpoint/agentsItems | subject.agents as items | R06.transport.native-process.endpoint.agents<br>R06.transport.native-process.template<br>R06.transport.native-process.endpoint.duplicate-agent |
| agent-endpoint/agentIdsItems | subject.agents as set-items (field=["id"]) | R06.transport.native-process.endpoint.duplicate-agent |
| agent-endpoint/cwdKindsItems | subject.cwd-kinds as items | R06.transport.native-process.endpoint.cwd-kinds |
| agent-endpoint/maxPromptBytesInt | subject.max-prompt-bytes as integer | R06.transport.native-process.endpoint.limits |
| agent-endpoint/maxOutputBytesInt | subject.max-output-bytes as integer | R06.transport.native-process.endpoint.limits |
| agent-endpoint/timeoutMsInt | subject.timeout-ms as integer | R06.transport.native-process.endpoint.limits |
| agent-template/action | parent.action as string | R06.transport.native-process.template.keys<br>R06.transport.native-process.template.prompt-input<br>R06.transport.native-process.template.conversation-id<br>R06.transport.native-process.template.envelope<br>R06.transport.native-process.template.prompt-file<br>R06.transport.native-process.template.placeholders<br>R06.transport.native-process.template.conversation-once<br>R06.transport.native-process.template.command.constrained<br>R06.transport.native-process.template.command.arg-params |
| agent-template/keys | subject.· as keys | R06.transport.native-process.template.keys<br>R06.transport.native-process.template.conversation-id<br>R06.transport.native-process.template.placeholders<br>R06.transport.native-process.template.conversation-once<br>R06.transport.native-process.template.command.constrained<br>R06.transport.native-process.template.command.arg-params |
| agent-template/promptInput | subject.prompt-input as string | R06.transport.native-process.template.keys<br>R06.transport.native-process.template.prompt-input<br>R06.transport.native-process.template.envelope<br>R06.transport.native-process.template.prompt-file |
| agent-template/newConversationId | subject.new-conversation-id as string | R06.transport.native-process.template.conversation-id |
| agent-template/envelopeType | subject.stdin-envelope as type | R06.transport.native-process.template.envelope |
| agent-template/envelopeCanonical | subject.stdin-envelope as canonical | R06.transport.native-process.template.envelope |
| agent-template/idString | subject.id as to-string (throwsAt=js:1934) | R06.transport.native-process.template.command.shape |
| agent-template/argvType | subject.argv as type | R06.transport.native-process.template.argv |
| agent-template/argvItems | subject.argv as items | R06.transport.native-process.template.prompt-file<br>R06.transport.native-process.template.placeholders<br>R06.transport.native-process.template.conversation-once<br>R06.transport.native-process.template.command.shape<br>R06.transport.native-process.template.command.args<br>R06.transport.native-process.template.command.unique-placeholders<br>R06.transport.native-process.template.command.constrained<br>R06.transport.native-process.template.command.arg-params |
| agent-template/argv0 | subject.argv as string (index=0) | R06.transport.native-process.template.command.program<br>R06.transport.native-process.template.command.indirect |
| body/endpointType | subject.endpoint as type | R09.body.http-endpoint |
| body/endpointOriginType | subject.endpoint.origin as type | R09.body.http-endpoint |
| body/endpointKeys | subject.endpoint as keys | R09.body.http-endpoint |
| body/keys | subject.· as keys | R09.body.http-endpoint<br>R09.body.request-pair<br>R09.body.request-kind<br>R09.body.request-cap<br>R09.body.request-limit<br>R09.body.response-pair<br>R09.body.response-kind<br>R09.body.response-cap<br>R09.body.response-limit<br>R09.body.content-type<br>R09.body.timeout |
| body/requestBody | subject.request-body as string | R09.body.request-kind<br>R09.body.request-cap<br>R09.body.request-limit |
| body/responseBody | subject.response-body as string | R09.body.response-kind<br>R09.body.response-cap<br>R09.body.response-limit |
| body/maxRequestBytesInt | subject.max-request-bytes as integer | R09.body.request-cap<br>R09.body.request-limit |
| body/maxResponseBytesInt | subject.max-response-bytes as integer | R09.body.response-cap<br>R09.body.response-limit |
| body/contentType | subject.content-type as string | R09.body.content-type |
| body/timeoutMsInt | subject.timeout-ms as integer | R09.body.timeout |
| disclosure/subjectType | subject.· as type | R08.disclosure.missing |
| disclosure/keys | subject.· as keys | R08.disclosure.keys<br>R08.disclosure.note<br>R08.disclosure.country-status<br>R08.disclosure.withdrawal |
| disclosure/countryStatus | subject.countryStatus as string | R08.disclosure.keys<br>R08.disclosure.note-pending<br>R08.disclosure.country-status<br>R08.disclosure.country-pending<br>R08.disclosure.confirm-condition<br>R08.disclosure.country<br>R08.disclosure.country-name<br>R08.disclosure.foreign-info-url |
| disclosure/country | subject.country as string | R08.disclosure.keys<br>R08.disclosure.country<br>R08.disclosure.country-name<br>R08.disclosure.foreign-info-url |
| disclosure/countryType | subject.country as type | R08.disclosure.country-pending |
| disclosure/specialCareBool | subject.special-care as boolean | R08.disclosure.keys<br>R08.disclosure.special-care-kinds |
| disclosure/specialCareType | subject.special-care as type | R08.disclosure.special-care |
| disclosure/frequency | subject.frequency as string | R08.disclosure.keys<br>R08.disclosure.frequency<br>R08.disclosure.withdrawal |
| disclosure/noteJson | subject.note as json | R08.disclosure.note<br>R08.disclosure.note-pending |
| disclosure/recipientJson | subject.recipient as json | R08.disclosure.recipient |
| disclosure/confirmConditionJson | subject.confirmCondition as json | R08.disclosure.confirm-condition |
| disclosure/dataItems | subject.data as items | R08.disclosure.data |
| disclosure/specialCareKindsItems | subject.special-care-kinds as items | R08.disclosure.special-care-kinds |
| disclosure/purposeJson | subject.purpose as json | R08.disclosure.purpose |
| disclosure/withdrawalJson | subject.withdrawal as json | R08.disclosure.withdrawal |
| disclosure/countryNameJson | subject.country-name as json | R08.disclosure.country-name |
| disclosure/foreignInfoUrl | subject.foreign-info-url as string | R08.disclosure.foreign-info-url |
| disclosure/foreignInfoUrlHref | subject.foreign-info-url as url (component=href) | R08.disclosure.foreign-info-url |
| disclosure/foreignInfoUrlProtocol | subject.foreign-info-url as url (component=protocol) | R08.disclosure.foreign-info-url |
| disclosure/foreignInfoUrlUsername | subject.foreign-info-url as url (component=username) | R08.disclosure.foreign-info-url |
| disclosure/foreignInfoUrlPassword | subject.foreign-info-url as url (component=password) | R08.disclosure.foreign-info-url |
