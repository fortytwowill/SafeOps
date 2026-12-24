# SafeOps glossary

This glossary fixes the words SafeOps uses for its safety records, platform objects and translations.

## Domain terms

**Tenant**:
A company workspace whose records are isolated from every other tenant. `tenants` holds the slug, name, default language, enabled languages, risk matrix and kiosk PIN; a person joins through `tenant_users`. The product shows this as **Workspace**.
_Avoid_: Account, organisation, database

**Membership**:
A person's place in one tenant: `tenant_users` stores the display name, locale override and invitation or removal status. Roles attach to that membership through `role_assignments`.
_Avoid_: User account, login, subscription

**Role**:
A named set of permissions inside a tenant, stored in `roles` with a stable key and a permissions list. `role_assignments` grants a role to a membership at a scope.
_Avoid_: Group, profile, access level

**Incident**:
An unplanned reported event in `incidents`, with a type (injury, illness, near miss, property damage, environmental, security, other), severity, status, occurred date, site and investigation. The user guide says to report anything that went wrong or almost went wrong.
_Avoid_: Accident, emergency, alert

**Near miss**:
The `near_miss` incident type: a close call where nobody was hurt. The record uses the `no_injury` severity; the user guide says a near miss reported today can stop an injury next month.
_Avoid_: Near accident, close call, incident without injury

**Corrective action**:
A standalone record in `corrective_actions` with reference, title, severity, status, owner, due date, root cause and action taken. Its source can be an incident, form response, audit finding or another record.
_Avoid_: Fix, task, action item

**Hazard assessment**:
A per-job hazard identification record in `hazid_assessments`, shown in the menu as **Hazard Assessments**. It snapshots the site, supervisor, job scope, PPE rows, questions and answers, tasks and a hazard list with controls, using an assessment type from `hazid_assessment_types`.
_Avoid_: Risk assessment, JHA, safety review

**Inspection**:
One concrete inspection of an `inspection_type`, stored in `inspection_records` with status draft, in progress, submitted or closed, plus inspector, site and criteria in `inspection_record_criteria`. The menu label is **Site Inspections**.
_Avoid_: Audit, check, walkthrough

**Journal**:
One person's dated field log in `journal_entries`, with title, rich text body, summary, photos, weather and AI tags. It is not the Toolbox Talk group meeting; the menu label is **Journals**.
_Avoid_: Diary, log, daily report

**Toolbox talk**:
A built-in form template from `packages/db/src/seed/toolbox-template.ts`, named **Toolbox Talk**, that records a group safety talk and attendee sign-in. The local seed adds it; new tenants do not receive it by default. It is no longer a native module: `apps/web/src/lib/nav/resolve.ts` pins it in the sidebar as **Toolbox talks** when the tenant has it.
_Avoid_: Safety meeting, toolbox session, talk

**Lift plan**:
A built-in form template seeded per tenant in `packages/db/src/seed/lift-plan-template.ts`, named **Lift Plan**. It recreates the legacy crane-lift form: job, personnel, loads and weights, rigging, pre-lift checklist, crane data and a lift diagram; the sidebar pins it as **Lift plans**.
_Avoid_: Crane permit, lift checklist, rigging plan

**PPE**:
Personal protective equipment: types, items with serial numbers and status, issues to people and inspections, stored in `ppe_types`, `ppe_items`, `ppe_issues` and `ppe_inspections`. The menu label is **PPE**.
_Avoid_: Safety gear, protective clothing, equipment

**Equipment unit**:
An item in the equipment register (`equipment_items`) with asset tag, serial number, type, category, department, QR token and status. QR scans, location history, work orders and inspections attach to that item.
_Avoid_: Asset, machine, device

**Work order**:
A maintenance or repair record in `equipment_work_orders` linked to one equipment item, with reference, status, priority, summary, action taken, cost and open and close dates.
_Avoid_: Ticket, job card, repair request

**Compliance obligation**:
A requirement authored in `compliance_obligations` with source module, subject kind, recurrence, next due date and an audience in `compliance_audience`. One model covers person-based, record-expiry and per-person-per-task sign-off requirements.
_Avoid_: Rule, policy, alert

**Training course**:
A course in `training_courses` with code, name, delivery type, duration and validity in months. `training_classes` schedule a course with an instructor, location, capacity and start and end times.
_Avoid_: Class, program, module

**Training class**:
A scheduled delivery of a course in `training_classes`: instructor, location, capacity, hours per day and start and end times. Attendance is tracked in `training_class_attendees`.
_Avoid_: Session, course, webinar

**Credential**:
A training certificate or externally issued skill credential that proves a person's qualification. `training_certificates` stores a verification token and revocation state; `training_skill_authorities` issue skill types that `training_skill_assignments` grant to people.
_Avoid_: Qualification, accreditation, login credential

**Builder app**:
A published form template in `form_templates`, built in the Builder and shown in the menu under its own name. Each app has immutable versions and collects `form_responses`; API access needs an explicit template grant.
_Avoid_: Form, custom module, plugin

**Form response**:
One filled submission of a Builder app version, stored in `form_responses` with status, current step, site, subject person and submitter. Investigations and equipment inspections are form responses linked to their source record.
_Avoid_: Submission, answer, survey result

**Flow**:
An event-driven automation graph attached to a form template or module, stored as `form_automations` in `packages/db/src/schema/forms.ts`. Gate decisions and signatures are stored in `flow_gates`.
_Avoid_: Workflow, automation rule, pipeline

**Brief**:
An AI-written, scheduled analysis of tenant data defined in `briefs` with a spec, data sources and a schedule. Each run keeps its evidence, structured result, model metadata and PDF in `brief_runs` and `brief_run_deliveries`.
_Avoid_: Report, summary, digest

**Document**:
A controlled document in the library (`documents`) with type, category, status, owner, review frequency and source attachment. Versions, acknowledgments and review sessions sit in linked tables.
_Avoid_: File, attachment, form

**Kiosk**:
A shared tablet at a jobsite entrance that records sign-in and sign-out scans. It authenticates with a tenant slug and a hashed PIN on `tenants.kiosk_pin`; scans land in `kiosk_scans` with site and crew.
_Avoid_: Terminal, tablet app, time clock

## Platform terms

**RLS**:
Row-level security: PostgreSQL filters tenant-owned rows with `tenant_id = current_setting('app.tenant_id')::uuid`. `withTenant()` sets that value for the transaction, `TENANT_SCOPED_TABLES` lists covered tables and `beaconhs_super` is the dedicated bypass role.
_Avoid_: Application-level filtering, soft delete, access control list

**Outbox**:
A durable event row written in the same transaction as the change that caused it. `domainEventOutbox` in `packages/db/src/schema/domain-events.ts` holds type, payload, subject and dedup key; `packages/events` publishes the row and `packages/jobs` scans pending rows with `domain_event_outbox_scan`.
_Avoid_: Message queue, event bus, webhook log

**Catalogue key**:
The `m_<hex>` id derived from the exact English source string by `systemMessageKey()` in `packages/i18n/src/system-key.ts`. Changing one word of a catalogued English literal changes its key and breaks lookup in `en.json`, `fr.json` and `es.json`.
_Avoid_: Translation id, message id, slug

**Overlay**:
A SafeOps translation file under `packages/i18n/src/messages/safeops/` merged over the upstream catalogue in `getAppMessages()`. Overlay values win, so SafeOps can add or replace copy without editing upstream message files.
_Avoid_: Override file, patch, locale pack

**Brand seam**:
A single place, `packages/safeops-brand`, that renders the product name **SafeOps** where upstream catalogued copy says **BeaconHS**, without changing the catalogue key.
_Avoid_: Find and replace, rebrand script, theme

## Terminology

French authority is the OQLF Grand dictionnaire terminologique, then CNESST usage. Spanish authority is neutral Latin American usage: `computadora`, `celular`, `usted`. French Canadian copy uses `vous`, the infinitive for actions (« Enregistrer »), sentence case and a non-breaking space before `:` and inside « ». Latin American Spanish uses `usted`, sentence case and opening `¿` and `¡`.

| English                 | fr-CA                           | es-419                      |
| ----------------------- | ------------------------------- | --------------------------- |
| Email                   | courriel                        | correo electrónico          |
| Sign in                 | Ouvrir une session              | Iniciar sesión              |
| Dashboard               | tableau de bord                 | panel                       |
| Incident                | incident                        | incidente                   |
| Near miss               | quasi-accident                  | cuasi accidente             |
| Corrective action       | mesure corrective               | acción correctiva           |
| Hazard assessment       | évaluation des dangers          | evaluación de peligros      |
| Inspection              | inspection                      | inspección                  |
| Toolbox talk            | pause sécurité                  | charla de seguridad         |
| Lockout                 | cadenassage                     | bloqueo y etiquetado        |
| PPE                     | ÉPI                             | EPP                         |
| Work order              | bon de travail                  | orden de trabajo            |
| Worker                  | travailleur                     | trabajador                  |
| Supervisor              | superviseur                     | supervisor                  |
| Crew                    | équipe                          | cuadrilla                   |
| Site                    | site                            | sitio                       |
| Training record         | dossier de formation            | registro de capacitación    |
| Slug                    | identifiant d’URL               | identificador de URL        |
| Record                  | dossier                         | registro                    |
| Equipment               | équipement                      | equipo                      |
| People                  | personnes                       | personas                    |
| Person                  | personne                        | persona                     |
| Assessment              | évaluation                      | evaluación                  |
| App                     | application                     | aplicación                  |
| Training                | formation                       | capacitación                |
| Unit                    | unité                           | unidad                      |
| Provider                | fournisseur                     | proveedor                   |
| Location                | lieu                            | ubicación                   |
| Document                | document                        | documento                   |
| Review                  | révision                        | revisión                    |
| Entry                   | entrée                          | entrada                     |
| Photo                   | photo                           | foto                        |
| History                 | historique                      | historial                   |
| Course                  | cours                           | curso                       |
| Card                    | carte                           | tarjeta                     |
| Report                  | rapport                         | informe                     |
| Role                    | rôle                            | rol                         |
| Compliance              | conformité                      | cumplimiento                |
| Draft                   | brouillon                       | borrador                    |
| Log                     | journal                         | bitácora                    |
| Requirement             | exigence                        | requisito                   |
| Tenant                  | espace de travail               | espacio de trabajo          |
| Department              | service                         | departamento                |
| Class                   | classe                          | clase                       |
| Job                     | tâche                           | trabajo                     |
| Certificate             | certificat                      | certificado                 |
| Maintenance             | entretien                       | mantenimiento               |
| Answer                  | réponse                         | respuesta                   |
| Schedule                | calendrier                      | calendario                  |
| Hazard                  | danger                          | peligro                     |
| Builder app             | application Builder             | aplicación Builder          |
| Company                 | entreprise                      | empresa                     |
| Control                 | contrôle                        | control                     |
| Phone                   | téléphone                       | teléfono                    |
| Signature               | signature                       | firma                       |
| Manager                 | gestionnaire                    | gerente                     |
| Holder                  | titulaire                       | titular                     |
| Device                  | appareil                        | dispositivo                 |
| Response                | réponse                         | respuesta                   |
| Checklist               | liste de vérification           | lista de verificación       |
| Flow                    | flux                            | flujo                       |
| Skill                   | compétence                      | habilidad                   |
| Credential              | attestation                     | credencial                  |
| Version                 | version                         | versión                     |
| Journal                 | journal                         | diario                      |
| Library                 | bibliothèque                    | biblioteca                  |
| Form                    | formulaire                      | formulario                  |
| Permission              | autorisation                    | permiso                     |
| Template                | modèle                          | plantilla                   |
| Tag                     | étiquette                       | etiqueta                    |
| Obligation              | obligation                      | obligación                  |
| Completion              | achèvement                      | finalización                |
| Question                | question                        | pregunta                    |
| SMS                     | SMS                             | SMS                         |
| Injury                  | blessure                        | lesión                      |
| Category                | catégorie                       | categoría                   |
| Book                    | recueil                         | compendio                   |
| Notification            | notification                    | notificación                |
| Employee                | employé                         | empleado                    |
| Reminder                | rappel                          | recordatorio                |
| Expiry                  | expiration                      | vencimiento                 |
| Sign-off                | approbation                     | aprobación                  |
| Service                 | service                         | servicio                    |
| Pre-use inspection      | inspection avant usage          | inspección previa al uso    |
| Check-in                | pointage d’entrée               | registro de entrada         |
| Check-out               | pointage de sortie              | registro de salida          |
| Safety                  | sécurité                        | seguridad                   |
| Note                    | note                            | nota                        |
| Administrator           | administrateur                  | administrador               |
| Risk                    | risque                          | riesgo                      |
| Custody                 | garde                           | custodia                    |
| Reference               | référence                       | referencia                  |
| Member                  | membre                          | miembro                     |
| Asset                   | actif                           | activo                      |
| Matrix                  | matrice                         | matriz                      |
| Manual                  | guide                           | manual                      |
| Issue                   | problème                        | problema                    |
| Severity                | gravité                         | gravedad                    |
| Delivery                | livraison                       | entrega                     |
| Task                    | tâche                           | tarea                       |
| Period                  | période                         | período                     |
| Assignment              | affectation                     | asignación                  |
| Assistant               | assistant                       | asistente                   |
| Condition               | état                            | condición                   |
| Reporting               | rapports                        | informes                    |
| Connection              | connexion                       | conexión                    |
| Audit                   | audit                           | auditoría                   |
| Automation              | automatisation                  | automatización              |
| Area                    | zone                            | área                        |
| Policy                  | politique                       | política                    |
| Message                 | message                         | mensaje                     |
| Lesson                  | leçon                           | lección                     |
| Vehicle                 | véhicule                        | vehículo                    |
| Chart                   | graphique                       | gráfico                     |
| Workflow                | flux de travail                 | flujo de trabajo            |
| Scan                    | numérisation                    | escaneo                     |
| Snapshot                | instantané                      | instantánea                 |
| Damage                  | dommage                         | daño                        |
| Kiosk                   | kiosque                         | quiosco                     |
| Cause                   | cause                           | causa                       |
| Observation             | observation                     | observación                 |
| Deadline                | échéance                        | plazo                       |
| Truck                   | camion                          | camión                      |
| Harness                 | harnais                         | arnés                       |
| Standard                | norme                           | norma                       |
| Conversation            | conversation                    | conversación                |
| Root cause              | cause racine                    | causa raíz                  |
| Attendee                | participant                     | asistente                   |
| Meter                   | compteur                        | medidor                     |
| Operator                | opérateur                       | operador                    |
| Property                | propriété                       | propiedad                   |
| Duration                | durée                           | duración                    |
| Instructor              | formateur                       | instructor                  |
| Odometer                | compteur kilométrique           | odómetro                    |
| Driver                  | conducteur                      | conductor                   |
| Acknowledgment          | prise de connaissance           | acuse de recibo             |
| Security                | sécurité                        | seguridad                   |
| Environmental           | environnemental                 | ambiental                   |
| Preventative step       | mesure préventive               | medida preventiva           |
| Metric                  | indicateur                      | métrica                     |
| Likelihood              | probabilité                     | probabilidad                |
| Emergency               | urgence                         | emergencia                  |
| Visitor                 | visiteur                        | visitante                   |
| Modified duty           | travail modifié                 | trabajo modificado          |
| Investigator            | enquêteur                       | investigador                |
| Procedure               | procédure                       | procedimiento               |
| Renewal                 | renouvellement                  | renovación                  |
| Illness                 | maladie                         | enfermedad                  |
| Witness                 | témoin                          | testigo                     |
| Crane                   | grue                            | grúa                        |
| Enrollment              | inscription                     | inscripción                 |
| Medical aid             | soins médicaux                  | atención médica             |
| Approver                | approbateur                     | aprobador                   |
| Impact                  | incidence                       | impacto                     |
| Author                  | auteur                          | autor                       |
| Contractor              | entrepreneur                    | contratista                 |
| Frequency               | fréquence                       | frecuencia                  |
| Reviewer                | réviseur                        | revisor                     |
| Exposure                | exposition                      | exposición                  |
| Fatality                | décès                           | fallecimiento               |
| Permit                  | permis                          | permiso                     |
| Coordinator             | coordonnateur                   | coordinador                 |
| Org unit                | unité organisationnelle         | unidad organizacional       |
| Trade                   | métier                          | oficio                      |
| Person group            | groupe de personnes             | grupo de personas           |
| Person title            | titre de personne               | título de persona           |
| Job title               | intitulé de poste               | puesto de trabajo           |
| Work day                | journée de travail              | jornada de trabajo          |
| Customer contact        | contact client                  | contacto del cliente        |
| PPE type                | type d’ÉPI                      | tipo de EPP                 |
| PPE item                | article d’ÉPI                   | artículo de EPP             |
| PPE issue               | remise d’ÉPI                    | entrega de EPP              |
| PPE inspection          | inspection d’ÉPI                | inspección de EPP           |
| Annual record           | dossier annuel                  | registro anual              |
| Criteria bank           | banque de critères              | banco de criterios          |
| Inspection bank         | banque d’inspections            | banco de inspecciones       |
| Inspection type         | type d’inspection               | tipo de inspección          |
| Inspection record       | dossier d’inspection            | registro de inspección      |
| Inspection criterion    | critère d’inspection            | criterio de inspección      |
| Equipment category      | catégorie d’équipement          | categoría de equipo         |
| Equipment type          | type d’équipement               | tipo de equipo              |
| Equipment item          | article d’équipement            | artículo de equipo          |
| Equipment log           | journal d’équipement            | bitácora de equipo          |
| Equipment meter         | compteur d’équipement           | medidor de equipo           |
| Service plan            | plan d’entretien                | plan de mantenimiento       |
| Inspection schedule     | calendrier d’inspections        | calendario de inspecciones  |
| Maintenance dispatch    | répartition des entretiens      | despacho de mantenimiento   |
| Checkout                | sortie d’équipement             | salida de equipo            |
| Telemetry observation   | observation télémétrique        | observación de telemetría   |
| Training course         | cours de formation              | curso de capacitación       |
| Training class          | classe de formation             | clase de capacitación       |
| Training certificate    | certificat de formation         | certificado de capacitación |
| Training assessment     | évaluation de formation         | evaluación de capacitación  |
| Skill type              | type de compétence              | tipo de habilidad           |
| Skill assignment        | attribution de compétence       | asignación de habilidad     |
| Assessment type         | type d’évaluation               | tipo de evaluación          |
| Hazard type             | type de danger                  | tipo de peligro             |
| Hazard list             | liste de dangers                | lista de peligros           |
| Control measure         | mesure de contrôle              | medida de control           |
| Compliance audience     | public cible                    | público objetivo            |
| Compliance dispatch     | envoi de conformité             | envío de cumplimiento       |
| Compliance status       | état de conformité              | estado de cumplimiento      |
| Incident classification | classification des incidents    | clasificación de incidentes |
| Injury type             | type de blessure                | tipo de lesión              |
| Root cause analysis     | analyse des causes racines      | análisis de causa raíz      |
| Preventative action     | action préventive               | acción preventiva           |
| Document type           | type de document                | tipo de documento           |
| Document category       | catégorie de document           | categoría de documento      |
| Document version        | version de document             | versión de documento        |
| Document book           | recueil de documents            | compendio de documentos     |
| Document review         | révision de document            | revisión de documento       |
| Acknowledgment session  | séance de prise de connaissance | sesión de acuse de recibo   |
| Management review       | revue de direction              | revisión de la dirección    |
| Form template           | modèle de formulaire            | plantilla de formulario     |
| Form response           | réponse au formulaire           | respuesta de formulario     |
| Form participant        | participant au formulaire       | participante del formulario |
| Flow gate               | étape de validation             | etapa de aprobación         |
| Brief                   | résumé                          | resumen                     |
| Brief schedule          | calendrier des résumés          | calendario de resúmenes     |
| Brief run               | exécution de résumé             | ejecución de resumen        |
| Brief delivery          | diffusion de résumé             | entrega de resumen          |
| Report definition       | définition de rapport           | definición de informe       |
| Report schedule         | calendrier de rapports          | calendario de informes      |
| Report run              | exécution de rapport            | ejecución de informe        |
| Report delivery         | diffusion de rapport            | entrega de informe          |
| Insight card            | carte d’analyse                 | tarjeta de análisis         |
| Insight dashboard       | tableau de bord d’analyse       | panel de análisis           |
| Data source             | source de données               | fuente de datos             |

### Forbidden terms

French Canadian: `e-mail`, `email` (use `courriel`), `EPI` without an accent (use `ÉPI`), `Salope`.
Latin American Spanish: `ordenador`, `móvil`, `vosotros`.

Machine-assisted, not reviewed by a native speaker.
