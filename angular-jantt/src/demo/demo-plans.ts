import type { ProjectPlan } from 'ngx-jantt';

export const MONTAGE_PLAN_ID = 'linie-04';
export const PROJEKTPLAN_ID = 'projektplan-jantt-angular';
export const UNSUPPORTED_PLAN_ID = 'plan-mit-sonderregeln';
export const ROADMAP_PLAN_ID = 'enterprise-roadmap';
export const ANDEN_SEILBAHN_PLAN_ID = 'anden-seilbahn';

export function createMontageDemoPlan(): ProjectPlan {
  return {
    id: MONTAGE_PLAN_ID,
    revision: 1,
    meta: {
      title: 'Inbetriebnahme Linie 04',
      start: '2027-01-10',
      end: '2027-01-29',
      defaultGapDays: 1
    },
    categories: {
      bau: { label: 'Montage', color: '#13796C' },
      test: { label: 'Prüfung', color: '#365DC3' },
      abnahme: { label: 'Abnahme', color: '#B45309' }
    },
    tasks: [
      {
        id: 'A',
        title: 'Montage',
        start: '2027-01-10',
        end: '2027-01-13',
        category: 'bau',
        color: '#13796C',
        assignee: 'Team Montage',
        role: 'Montage'
      },
      {
        id: 'B',
        title: 'Probelauf',
        start: '2027-01-14',
        end: '2027-01-16',
        category: 'test',
        color: '#365DC3',
        assignee: 'Team Prüfung',
        role: 'QS'
      },
      {
        id: 'C',
        title: 'Endabnahme',
        start: '2027-01-17',
        end: '2027-01-19',
        category: 'abnahme',
        color: '#B45309',
        assignee: 'Abnahmeleitung',
        role: 'Freigabe'
      }
    ],
    links: [
      { id: 'L1', source: 'A', target: 'B', type: 'FS', lagDays: 0 },
      { id: 'L2', source: 'B', target: 'C', type: 'FS', lagDays: 0 }
    ]
  };
}

/**
 * Second demo plan with eight work packages
 * (8 work packages AP1–AP8, project end 2027-02-19, `fields.aufwandPT`).
 */
export function createProjektplanDemoPlan(): ProjectPlan {
  return {
    id: PROJEKTPLAN_ID,
    revision: 1,
    meta: {
      title: 'Jantt in Angular · Pilotplan (8 Arbeitspakete)',
      start: '2027-01-11',
      end: '2027-02-19',
      defaultGapDays: 1
    },
    categories: {
      planung: { label: 'Planung & Architektur', color: '#0F766E' },
      frontend: { label: 'Angular Frontend', color: '#2563EB' },
      backend: { label: 'Backend & API', color: '#7C3AED' },
      integration: { label: 'Integration', color: '#D97706' },
      abnahme: { label: 'QS & Pilotfreigabe', color: '#059669' }
    },
    tasks: [
      {
        id: 'AP1',
        title: 'AP1 Umfang und Datenmodell',
        start: '2027-01-11',
        end: '2027-01-12',
        category: 'planung',
        color: '#0F766E',
        assignee: 'Fachbereich und Angular',
        role: 'Fachbereich und Angular',
        fields: { aufwandPT: 2 }
      },
      {
        id: 'AP2',
        title: 'AP2 Terminberechnung prüfen',
        start: '2027-01-13',
        end: '2027-01-15',
        category: 'frontend',
        color: '#1D4ED8',
        assignee: 'Angular',
        role: 'Angular',
        fields: { aufwandPT: 3 }
      },
      {
        id: 'AP3',
        title: 'AP3 Angular-Komponente und Adapter',
        start: '2027-01-18',
        end: '2027-01-22',
        category: 'frontend',
        color: '#2563EB',
        assignee: 'Angular',
        role: 'Angular',
        fields: { aufwandPT: 5 }
      },
      {
        id: 'AP4',
        title: 'AP4 API und Speicherung',
        start: '2027-01-18',
        end: '2027-01-29',
        category: 'backend',
        color: '#7C3AED',
        assignee: 'Backend',
        role: 'Backend',
        fields: { aufwandPT: 6 }
      },
      {
        id: 'AP5',
        title: 'AP5 Bearbeitung und Regeln',
        start: '2027-01-25',
        end: '2027-01-29',
        category: 'frontend',
        color: '#3B82F6',
        assignee: 'Angular',
        role: 'Angular',
        fields: { aufwandPT: 5 }
      },
      {
        id: 'AP6',
        title: 'AP6 Frontend und API verbinden',
        start: '2027-02-01',
        end: '2027-02-05',
        category: 'integration',
        color: '#D97706',
        assignee: 'Angular und Backend',
        role: 'Angular und Backend',
        fields: { aufwandPT: 5 }
      },
      {
        id: 'AP7',
        title: 'AP7 Abnahmetests',
        start: '2027-02-08',
        end: '2027-02-12',
        category: 'abnahme',
        color: '#059669',
        assignee: 'Qualitätssicherung und Angular',
        role: 'Qualitätssicherung und Angular',
        fields: { aufwandPT: 5 }
      },
      {
        id: 'AP8',
        title: 'AP8 Pilot und Freigabe',
        start: '2027-02-15',
        end: '2027-02-19',
        category: 'abnahme',
        color: '#047857',
        assignee: 'Fachbereich und Entwicklung',
        role: 'Fachbereich und Entwicklung',
        fields: { aufwandPT: 3 }
      }
    ],
    links: [
      { id: 'L-AP1-AP2', source: 'AP1', target: 'AP2', type: 'FS', lagDays: 0 },
      { id: 'L-AP2-AP3', source: 'AP2', target: 'AP3', type: 'FS', lagDays: 0 },
      { id: 'L-AP2-AP4', source: 'AP2', target: 'AP4', type: 'FS', lagDays: 0 },
      { id: 'L-AP3-AP5', source: 'AP3', target: 'AP5', type: 'FS', lagDays: 0 },
      { id: 'L-AP4-AP6', source: 'AP4', target: 'AP6', type: 'FS', lagDays: 0 },
      { id: 'L-AP5-AP6', source: 'AP5', target: 'AP6', type: 'FS', lagDays: 0 },
      { id: 'L-AP6-AP7', source: 'AP6', target: 'AP7', type: 'FS', lagDays: 0 },
      { id: 'L-AP7-AP8', source: 'AP7', target: 'AP8', type: 'FS', lagDays: 0 }
    ]
  };
}

export function createUnsupportedReadOnlyDemoPlan(): ProjectPlan {
  return {
    id: UNSUPPORTED_PLAN_ID,
    revision: 1,
    meta: {
      title: 'Sonderplan mit SS-Beziehung & Versatz (Nur Lesen)',
      start: '2027-01-10',
      end: '2027-02-10',
      defaultGapDays: 1,
      useWorkingDays: true
    },
    categories: {
      spezial: { label: 'Spezial', color: '#7C3AED' }
    },
    tasks: [
      {
        id: 'S1',
        title: 'Vorbereitung',
        start: '2027-01-11',
        end: '2027-01-14',
        category: 'spezial',
        color: '#7C3AED'
      },
      {
        id: 'S2',
        title: 'Paralleler Ausbau (+2d SS)',
        start: '2027-01-13',
        end: '2027-01-19',
        category: 'spezial',
        color: '#2563EB'
      }
    ],
    links: [
      { id: 'LS1', source: 'S1', target: 'S2', type: 'SS', lagDays: 2 }
    ]
  };
}

export function createEnterpriseRoadmapDemoPlan(): ProjectPlan {
  const rawPlan: ProjectPlan = {
    id: ROADMAP_PLAN_ID,
    revision: 1,
    meta: {
      title: 'Produktlaunch Q1 2027 · Roadmap & Budget',
      start: '2027-01-04',
      end: '2027-03-15',
      defaultGapDays: 1
    },
    categories: {
      strategy: { label: 'Strategie', color: '#036A9E' },
      design: { label: 'Design & UX', color: '#7C3AED' },
      engineering: { label: 'Engineering', color: '#0F766E' },
      qa: { label: 'QA & Sicherheit', color: '#D97706' },
      launch: { label: 'Go-Live', color: '#059669' }
    },
    tasks: [
      {
        id: 'R1',
        title: 'Produkt-Spezifikation & Architektur',
        start: '2027-01-04',
        end: '2027-01-10',
        category: 'strategy',
        color: '#036A9E',
        status: 'completed',
        progress: 1,
        assignee: 'Elena M.',
        estimatedCost: 8500,
        actualCost: 8200
      },
      {
        id: 'R2',
        title: 'Swiss-Modern Design System',
        start: '2027-01-11',
        end: '2027-01-19',
        category: 'design',
        color: '#7C3AED',
        status: 'completed',
        progress: 1,
        assignee: 'Lukas K.',
        estimatedCost: 11000,
        actualCost: 10600
      },
      {
        id: 'R3',
        title: 'Angular Komponenten-Kern (ngx-jantt)',
        start: '2027-01-11',
        end: '2027-01-28',
        category: 'engineering',
        color: '#0F766E',
        status: 'in-progress',
        progress: 0.75,
        assignee: 'Team Frontend',
        estimatedCost: 24000,
        actualCost: 18500
      },
      {
        id: 'R4',
        title: 'Backend-API & Transaktionen',
        start: '2027-01-20',
        end: '2027-02-05',
        category: 'engineering',
        color: '#0D9488',
        status: 'in-progress',
        progress: 0.55,
        assignee: 'Team Backend',
        estimatedCost: 22000,
        actualCost: 13200
      },
      {
        id: 'R5',
        title: 'MS Project / P6 Interop-Anbindung',
        start: '2027-01-29',
        end: '2027-02-08',
        category: 'engineering',
        color: '#0284C7',
        status: 'in-progress',
        progress: 0.4,
        assignee: 'Jonas R.',
        estimatedCost: 12000,
        actualCost: 5400
      },
      {
        id: 'R6',
        title: 'Security- & Rollen-Audit',
        start: '2027-02-06',
        end: '2027-02-14',
        category: 'qa',
        color: '#D97706',
        status: 'blocked',
        progress: 0.15,
        assignee: 'SecOps',
        estimatedCost: 9500,
        actualCost: 1800
      },
      {
        id: 'R7',
        title: 'End-to-End & Lastabnahme (500+ Tasks)',
        start: '2027-02-09',
        end: '2027-02-19',
        category: 'qa',
        color: '#B45309',
        status: 'not-started',
        progress: 0,
        assignee: 'QA Team',
        estimatedCost: 11500,
        actualCost: 0
      },
      {
        id: 'R8',
        title: 'Pilotbetrieb Fachbereich',
        start: '2027-02-20',
        end: '2027-03-03',
        category: 'launch',
        color: '#059669',
        status: 'not-started',
        progress: 0,
        assignee: 'Fachbereich',
        estimatedCost: 7000,
        actualCost: 0
      },
      {
        id: 'R9',
        title: 'Produktionsfreigabe & Rollout',
        start: '2027-03-04',
        end: '2027-03-10',
        category: 'launch',
        color: '#047857',
        status: 'not-started',
        progress: 0,
        assignee: 'Release Mgmt',
        estimatedCost: 6000,
        actualCost: 0
      }
    ],
    links: [
      { id: 'LR1', source: 'R1', target: 'R2', type: 'FS', lagDays: 0 },
      { id: 'LR2', source: 'R1', target: 'R3', type: 'FS', lagDays: 0 },
      { id: 'LR3', source: 'R2', target: 'R4', type: 'FS', lagDays: 0 },
      { id: 'LR4', source: 'R3', target: 'R5', type: 'FS', lagDays: 0 },
      { id: 'LR5', source: 'R4', target: 'R6', type: 'FS', lagDays: 0 },
      { id: 'LR6', source: 'R5', target: 'R7', type: 'FS', lagDays: 0 },
      { id: 'LR7', source: 'R6', target: 'R8', type: 'FS', lagDays: 0 },
      { id: 'LR8', source: 'R7', target: 'R8', type: 'FS', lagDays: 0 },
      { id: 'LR9', source: 'R8', target: 'R9', type: 'FS', lagDays: 0 }
    ],
    notes: [
      {
        id: 'note-init-1',
        title: 'Architektur-Entscheidung Swiss Light',
        content: 'Alle Ansichten (**Timeline**, **Canvas**, **Kanban**, **Aufgaben**, **Health & PM**, **Notizen** & **JSON-Editor**) teilen denselben bestätigten Planzustand aus `ngx-jantt`.',
        color: '#3B82F6',
        pinned: true,
        tags: ['Architektur', 'ngx-jantt'],
        taskIds: ['R1', 'R3'],
        createdAt: '2027-01-05 09:30',
        updatedAt: '2027-01-05 09:30'
      },
      {
        id: 'note-init-2',
        title: 'Abnahme & Rollout Checkliste',
        content: '- Interop-Export nach **MS Project (.xml)** und **Primavera P6 (.xer)** prüfen\n- Lasttest mit `500+` Aufgaben auf /R7 dokumentieren\n- Freigabe mit @Release Mgmt abstimmen',
        color: '#10B981',
        pinned: false,
        tags: ['QA', 'Release'],
        taskIds: ['R7', 'R9'],
        createdAt: '2027-01-12 14:15',
        updatedAt: '2027-01-12 14:15'
      }
    ]
  };
  const rMeta: Record<string, { wbs: string; priority: string; tags: string[] }> = {
    R1: { wbs: '1.1', priority: 'high', tags: ['Architektur', 'Spec'] },
    R2: { wbs: '1.2', priority: 'medium', tags: ['Design', 'Swiss'] },
    R3: { wbs: '2.1', priority: 'urgent', tags: ['Angular', 'ngx-jantt'] },
    R4: { wbs: '2.2', priority: 'high', tags: ['Backend', 'API'] },
    R5: { wbs: '2.3', priority: 'medium', tags: ['Interop', 'XML/XER'] },
    R6: { wbs: '3.1', priority: 'urgent', tags: ['Security', 'Audit'] },
    R7: { wbs: '3.2', priority: 'high', tags: ['E2E', 'Lasttest'] },
    R8: { wbs: '4.1', priority: 'medium', tags: ['Pilot'] },
    R9: { wbs: '4.2', priority: 'high', tags: ['Go-Live', 'Release'] }
  };
  const plan = {
    ...rawPlan,
    tasks: rawPlan.tasks.map((t) => ({ ...t, ...(rMeta[t.id] ?? {}) }))
  };
  return plan;
}

export function createAndenSeilbahnDemoPlan(): ProjectPlan {
  const rawPlan: ProjectPlan = {
    id: ANDEN_SEILBAHN_PLAN_ID,
    revision: 1,
    meta: {
      title: 'Lastenseilbahn Anden (4.200 m) · Auftrag bis Endabnahme',
      start: '2027-01-04',
      end: '2027-12-31',
      defaultGapDays: 1
    },
    categories: {
      auftrag: { label: 'Auftrag & Behörde', color: '#036A9E' },
      projektierung: { label: 'Projektierung & Berechnung', color: '#7C3AED' },
      einkauf: { label: 'Einkauf & Beschaffung', color: '#D97706' },
      fertigung: { label: 'Fertigung & FAT', color: '#0F766E' },
      logistik: { label: 'Tiefbau & Auslieferung', color: '#2563EB' },
      montage: { label: 'Montage & Inbetriebnahme', color: '#059669' }
    },
    tasks: [
      // Phase 1: Auftragserfassung & Genehmigung
      {
        id: 'A01',
        title: 'Auftragserfassung, Lastenheft & Vertragsprüfung',
        start: '2027-01-04',
        end: '2027-01-12',
        category: 'auftrag',
        color: '#036A9E',
        status: 'completed',
        progress: 1,
        assignee: 'Vertrieb & Recht',
        role: 'Projektleitung',
        estimatedCost: 28000,
        actualCost: 27400,
        fields: { aufwandPT: 12, phase: 'Auftragserfassung' }
      },
      {
        id: 'A02',
        title: 'Projekt-Kick-off, Terminrahmen & Risikomatrix',
        start: '2027-01-13',
        end: '2027-01-19',
        category: 'auftrag',
        color: '#0284C7',
        status: 'completed',
        progress: 1,
        assignee: 'Gesamtprojektleitung',
        role: 'PMO',
        estimatedCost: 19000,
        actualCost: 18500,
        fields: { aufwandPT: 10, phase: 'Auftragserfassung' }
      },
      {
        id: 'A03',
        title: 'Geländevermessung (LiDAR) & Geologie Anden-Trasse',
        start: '2027-01-20',
        end: '2027-02-08',
        category: 'auftrag',
        color: '#036A9E',
        status: 'completed',
        progress: 1,
        assignee: 'Vermessung Anden',
        role: 'Geotechnik',
        estimatedCost: 92000,
        actualCost: 95200,
        fields: { aufwandPT: 28, hoeheM: 4200, phase: 'Voruntersuchung' }
      },
      {
        id: 'A04',
        title: 'Seilbahnrechtliche Genehmigung & Umweltauflagen',
        start: '2027-02-09',
        end: '2027-03-05',
        category: 'auftrag',
        color: '#075985',
        status: 'in-progress',
        progress: 0.75,
        assignee: 'Behördenmanagement',
        role: 'Genehmigung',
        estimatedCost: 64000,
        actualCost: 48000,
        fields: { aufwandPT: 22, phase: 'Genehmigung' }
      },

      // Phase 2: Projektierung & Berechnung
      {
        id: 'E01',
        title: 'Trassenprojektierung & Seillinien-Längsprofil (4,8 km)',
        start: '2027-02-09',
        end: '2027-02-26',
        category: 'projektierung',
        color: '#7C3AED',
        status: 'completed',
        progress: 1,
        assignee: 'Seilbahn-Projektierung',
        role: 'Engineering',
        estimatedCost: 76000,
        actualCost: 74500,
        fields: { aufwandPT: 32, spannweiteKm: 4.8 }
      },
      {
        id: 'E02',
        title: 'Seilstatik & Lastfallberechnung (Wind/Vereisung 4.200 m)',
        start: '2027-02-27',
        end: '2027-03-19',
        category: 'projektierung',
        color: '#6D28D9',
        status: 'in-progress',
        progress: 0.8,
        assignee: 'Berechnungsbüro Statik',
        role: 'Berechnung',
        estimatedCost: 88000,
        actualCost: 71000,
        fields: { aufwandPT: 35, nutzlastT: 12 }
      },
      {
        id: 'E03',
        title: 'Antriebs-, Getriebe- & Sicherheitsbremsen-Auslegung',
        start: '2027-02-27',
        end: '2027-03-18',
        category: 'projektierung',
        color: '#8B5CF6',
        status: 'in-progress',
        progress: 0.65,
        assignee: 'Maschinenbau Antrieb',
        role: 'Berechnung',
        estimatedCost: 72000,
        actualCost: 49000,
        fields: { aufwandPT: 26, leistungKW: 680 }
      },
      {
        id: 'E04',
        title: 'Stützenstatik & Felsanker-/Fundamentbemessung (8 Stützen)',
        start: '2027-03-20',
        end: '2027-04-12',
        category: 'projektierung',
        color: '#7C3AED',
        status: 'in-progress',
        progress: 0.4,
        assignee: 'Stahl- & Tiefbaustatik',
        role: 'Berechnung',
        estimatedCost: 96000,
        actualCost: 41000,
        fields: { aufwandPT: 38, stuetzen: 8 }
      },
      {
        id: 'E05',
        title: 'Elektro-, SPS-Steuerungs- & Sicherheitskonzept (SIL 3)',
        start: '2027-03-19',
        end: '2027-04-10',
        category: 'projektierung',
        color: '#9333EA',
        status: 'in-progress',
        progress: 0.5,
        assignee: 'Automatisierung',
        role: 'Elektrotechnik',
        estimatedCost: 68000,
        actualCost: 35000,
        fields: { aufwandPT: 25, sicherheit: 'SIL3' }
      },
      {
        id: 'E06',
        title: 'Detailkonstruktion Berg-/Talstation & 12-t-Laufwerke',
        start: '2027-03-20',
        end: '2027-04-20',
        category: 'projektierung',
        color: '#6D28D9',
        status: 'in-progress',
        progress: 0.35,
        assignee: 'Konstruktion Mechanik',
        role: 'CAD',
        estimatedCost: 118000,
        actualCost: 44000,
        fields: { aufwandPT: 48 }
      },
      {
        id: 'E07',
        title: 'Prüfstatik-Freigabe & Design-Freeze (Meilenstein)',
        start: '2027-04-21',
        end: '2027-05-05',
        category: 'projektierung',
        color: '#5B21B6',
        status: 'not-started',
        progress: 0,
        assignee: 'Prüfsachverständiger',
        role: 'Freigabe',
        estimatedCost: 42000,
        actualCost: 0,
        fields: { aufwandPT: 14 }
      },

      // Phase 3: Einkauf & Beschaffung
      {
        id: 'P01',
        title: 'Einkauf & Vergabe Trag- und Zugseile (vollverschlossen)',
        start: '2027-03-20',
        end: '2027-04-06',
        category: 'einkauf',
        color: '#D97706',
        status: 'in-progress',
        progress: 0.5,
        assignee: 'Strategischer Einkauf',
        role: 'Einkauf',
        estimatedCost: 340000,
        actualCost: 85000,
        fields: { aufwandPT: 10, seillaengeM: 10200 }
      },
      {
        id: 'P02',
        title: 'Beschaffung Hauptantrieb, Kegelstirnradgetriebe & Notdiesel',
        start: '2027-03-19',
        end: '2027-04-08',
        category: 'einkauf',
        color: '#B45309',
        status: 'in-progress',
        progress: 0.35,
        assignee: 'Technischer Einkauf',
        role: 'Einkauf',
        estimatedCost: 295000,
        actualCost: 60000,
        fields: { aufwandPT: 12 }
      },
      {
        id: 'P03',
        title: 'Einkauf Hochgebirgs-Baustahl, Rollenbatterien & Seilscheiben',
        start: '2027-04-21',
        end: '2027-05-08',
        category: 'einkauf',
        color: '#EA580C',
        status: 'not-started',
        progress: 0,
        assignee: 'Stahleinkauf',
        role: 'Einkauf',
        estimatedCost: 260000,
        actualCost: 0,
        fields: { aufwandPT: 14, stahlT: 145 }
      },
      {
        id: 'P04',
        title: 'Beschaffung Sicherheits-SPS, Umrichter & Wind-/Eissensorik',
        start: '2027-04-11',
        end: '2027-05-04',
        category: 'einkauf',
        color: '#C2410C',
        status: 'blocked',
        progress: 0.15,
        assignee: 'Elektro-Einkauf',
        role: 'Einkauf',
        estimatedCost: 148000,
        actualCost: 22000,
        fields: { aufwandPT: 11, hinweis: 'Lieferzeit Frequenzumrichter prüfen' }
      },
      {
        id: 'P05',
        title: 'Seilwerk-Fertigung & Werkslieferung Trag-/Zugseile',
        start: '2027-04-07',
        end: '2027-06-18',
        category: 'einkauf',
        color: '#F59E0B',
        status: 'not-started',
        progress: 0,
        assignee: 'Seillieferant Werk',
        role: 'Lieferant',
        estimatedCost: 45000,
        actualCost: 0,
        fields: { aufwandPT: 8 }
      },
      {
        id: 'P06',
        title: 'Lieferung Antriebsstrang, Bremsaggregat & Notmotor',
        start: '2027-04-09',
        end: '2027-06-25',
        category: 'einkauf',
        color: '#D97706',
        status: 'not-started',
        progress: 0,
        assignee: 'Antriebslieferant',
        role: 'Lieferant',
        estimatedCost: 38000,
        actualCost: 0,
        fields: { aufwandPT: 6 }
      },

      // Phase 4: Fertigung & Werksprüfung (FAT)
      {
        id: 'F01',
        title: 'Stahlbau-Fertigung 8 Fachwerkstützen & Stützenjoche',
        start: '2027-05-09',
        end: '2027-06-28',
        category: 'fertigung',
        color: '#0F766E',
        status: 'not-started',
        progress: 0,
        assignee: 'Stahlbauwerk Halle 1',
        role: 'Fertigung',
        estimatedCost: 310000,
        actualCost: 0,
        fields: { aufwandPT: 95 }
      },
      {
        id: 'F02',
        title: 'Fertigung Berg- & Talstations-Stahlbau + Abspannrahmen',
        start: '2027-05-09',
        end: '2027-07-08',
        category: 'fertigung',
        color: '#0D9488',
        status: 'not-started',
        progress: 0,
        assignee: 'Stahlbauwerk Halle 2',
        role: 'Fertigung',
        estimatedCost: 345000,
        actualCost: 0,
        fields: { aufwandPT: 110 }
      },
      {
        id: 'F03',
        title: 'Fertigung 12-t-Lastgehänge, Laufwerke & Fangbremsen',
        start: '2027-05-09',
        end: '2027-06-30',
        category: 'fertigung',
        color: '#14B8A6',
        status: 'not-started',
        progress: 0,
        assignee: 'Maschinenbau Werk',
        role: 'Fertigung',
        estimatedCost: 195000,
        actualCost: 0,
        fields: { aufwandPT: 64 }
      },
      {
        id: 'F04',
        title: 'Schaltschrankbau, SPS-Programmierung & Sicherheitslogik',
        start: '2027-05-05',
        end: '2027-06-24',
        category: 'fertigung',
        color: '#115E59',
        status: 'not-started',
        progress: 0,
        assignee: 'Elektrowerkstatt & SW',
        role: 'Steuerung',
        estimatedCost: 132000,
        actualCost: 0,
        fields: { aufwandPT: 52 }
      },
      {
        id: 'F05',
        title: 'Feuerverzinkung, Korrosionsschutz & ZfP-Schweißprüfung',
        start: '2027-07-01',
        end: '2027-07-18',
        category: 'fertigung',
        color: '#0F766E',
        status: 'not-started',
        progress: 0,
        assignee: 'Oberflächentechnik & QS',
        role: 'Qualität',
        estimatedCost: 84000,
        actualCost: 0,
        fields: { aufwandPT: 24 }
      },
      {
        id: 'F06',
        title: 'Werksvormontage Antrieb/Steuerung & Werksabnahme (FAT)',
        start: '2027-07-09',
        end: '2027-07-24',
        category: 'fertigung',
        color: '#134E4A',
        status: 'not-started',
        progress: 0,
        assignee: 'Prüffeld & Kunde',
        role: 'FAT',
        estimatedCost: 68000,
        actualCost: 0,
        fields: { aufwandPT: 22 }
      },

      // Phase 5: Tiefbau Anden & Auslieferung/Logistik
      {
        id: 'B01',
        title: 'Baustelleneinrichtung, Höhencamp & Zufahrten (Anden)',
        start: '2027-05-06',
        end: '2027-06-04',
        category: 'logistik',
        color: '#1D4ED8',
        status: 'not-started',
        progress: 0,
        assignee: 'Bauleitung Anden',
        role: 'Tiefbau',
        estimatedCost: 165000,
        actualCost: 0,
        fields: { aufwandPT: 42 }
      },
      {
        id: 'B02',
        title: 'Felsaushub, Mikropfähle & Betonfundamente Stationen/Stützen',
        start: '2027-06-05',
        end: '2027-08-05',
        category: 'logistik',
        color: '#2563EB',
        status: 'not-started',
        progress: 0,
        assignee: 'Tiefbau-Partner Peru/Chile',
        role: 'Tiefbau',
        estimatedCost: 390000,
        actualCost: 0,
        fields: { aufwandPT: 120 }
      },
      {
        id: 'L01',
        title: 'Seefracht-Verpackung (Container/Flat-Racks) & Exportzoll',
        start: '2027-07-25',
        end: '2027-08-08',
        category: 'logistik',
        color: '#3B82F6',
        status: 'not-started',
        progress: 0,
        assignee: 'Exportlogistik',
        role: 'Versand',
        estimatedCost: 78000,
        actualCost: 0,
        fields: { aufwandPT: 18 }
      },
      {
        id: 'L02',
        title: 'Seetransport Europa → Pazifikhafen & Importverzollung',
        start: '2027-08-09',
        end: '2027-09-08',
        category: 'logistik',
        color: '#1E40AF',
        status: 'not-started',
        progress: 0,
        assignee: 'Internationale Spedition',
        role: 'Seefracht',
        estimatedCost: 145000,
        actualCost: 0,
        fields: { aufwandPT: 15 }
      },
      {
        id: 'L03',
        title: 'Schwertransport Andenpass (4.500 m) & Auslieferung Baustelle',
        start: '2027-09-09',
        end: '2027-09-24',
        category: 'logistik',
        color: '#2563EB',
        status: 'not-started',
        progress: 0,
        assignee: 'Schwerlast-Logistik Anden',
        role: 'Auslieferung',
        estimatedCost: 112000,
        actualCost: 0,
        fields: { aufwandPT: 24 }
      },

      // Phase 6: Montage, Seilzug & Inbetriebnahme
      {
        id: 'M01',
        title: 'Stahlbaumontage Tal- & Bergstation inkl. Spanngewicht',
        start: '2027-09-25',
        end: '2027-10-18',
        category: 'montage',
        color: '#059669',
        status: 'not-started',
        progress: 0,
        assignee: 'Montageteam Stationen',
        role: 'Montage',
        estimatedCost: 185000,
        actualCost: 0,
        fields: { aufwandPT: 68 }
      },
      {
        id: 'M02',
        title: 'Stützenmontage (8 Stützen) mit Schwerlasthubschrauber',
        start: '2027-09-25',
        end: '2027-10-16',
        category: 'montage',
        color: '#10B981',
        status: 'not-started',
        progress: 0,
        assignee: 'Höhenmontage & Heli-Crew',
        role: 'Montage',
        estimatedCost: 240000,
        actualCost: 0,
        fields: { aufwandPT: 54 }
      },
      {
        id: 'M03',
        title: 'Einbau Hauptantrieb, Bremsen, Umlenkscheiben & Notmotor',
        start: '2027-10-19',
        end: '2027-11-02',
        category: 'montage',
        color: '#047857',
        status: 'not-started',
        progress: 0,
        assignee: 'Maschinenbau-Monteure',
        role: 'Montage',
        estimatedCost: 94000,
        actualCost: 0,
        fields: { aufwandPT: 34 }
      },
      {
        id: 'M04',
        title: 'Vorseilzug, Trag-/Zugseilzug, Vergussköpfe & Spleißen',
        start: '2027-10-19',
        end: '2027-11-10',
        category: 'montage',
        color: '#059669',
        status: 'not-started',
        progress: 0,
        assignee: 'Seilzug-Spezialisten',
        role: 'Seiltechnik',
        estimatedCost: 138000,
        actualCost: 0,
        fields: { aufwandPT: 46 }
      },
      {
        id: 'M05',
        title: 'Elektromontage, Schaltschränke, Funk & Hochgebirgs-Blitzschutz',
        start: '2027-11-03',
        end: '2027-11-18',
        category: 'montage',
        color: '#065F46',
        status: 'not-started',
        progress: 0,
        assignee: 'Elektromontage & SPS',
        role: 'Inbetriebnahme',
        estimatedCost: 86000,
        actualCost: 0,
        fields: { aufwandPT: 32 }
      },
      {
        id: 'M06',
        title: 'Laufwerke auflegen, Kalt- & 125%-Überlast-Probelauf',
        start: '2027-11-19',
        end: '2027-12-06',
        category: 'montage',
        color: '#047857',
        status: 'not-started',
        progress: 0,
        assignee: 'Inbetriebnahme-Team',
        role: 'Prüfung',
        estimatedCost: 78000,
        actualCost: 0,
        fields: { aufwandPT: 30 }
      },
      {
        id: 'M07',
        title: 'Behördliche Seilbahnabnahme & Betreiberschulung',
        start: '2027-12-07',
        end: '2027-12-16',
        category: 'montage',
        color: '#059669',
        status: 'not-started',
        progress: 0,
        assignee: 'Behörde & Schulungsleiter',
        role: 'Abnahme',
        estimatedCost: 48000,
        actualCost: 0,
        fields: { aufwandPT: 16 }
      },
      {
        id: 'M08',
        title: 'Endabnahme, As-Built-Dokumentation & Schlüsselübergabe',
        start: '2027-12-17',
        end: '2027-12-23',
        category: 'montage',
        color: '#064E3B',
        status: 'not-started',
        progress: 0,
        assignee: 'Projektleitung & Kunde',
        role: 'Übergabe',
        estimatedCost: 32000,
        actualCost: 0,
        fields: { aufwandPT: 10 }
      }
    ],
    links: [
      // Auftrag & Voruntersuchung
      { id: 'LA01', source: 'A01', target: 'A02', type: 'FS', lagDays: 0 },
      { id: 'LA02', source: 'A02', target: 'A03', type: 'FS', lagDays: 0 },
      { id: 'LA03', source: 'A03', target: 'A04', type: 'FS', lagDays: 0 },
      { id: 'LA04', source: 'A03', target: 'E01', type: 'FS', lagDays: 0 },

      // Projektierung & Berechnung
      { id: 'LE01', source: 'E01', target: 'E02', type: 'FS', lagDays: 0 },
      { id: 'LE02', source: 'E01', target: 'E03', type: 'FS', lagDays: 0 },
      { id: 'LE03', source: 'E02', target: 'E04', type: 'FS', lagDays: 0 },
      { id: 'LE04', source: 'A04', target: 'E04', type: 'FS', lagDays: 0 },
      { id: 'LE05', source: 'E03', target: 'E05', type: 'FS', lagDays: 0 },
      { id: 'LE06', source: 'E02', target: 'E06', type: 'FS', lagDays: 0 },
      { id: 'LE07', source: 'E03', target: 'E06', type: 'FS', lagDays: 0 },
      { id: 'LE08', source: 'E04', target: 'E07', type: 'FS', lagDays: 0 },
      { id: 'LE09', source: 'E05', target: 'E07', type: 'FS', lagDays: 0 },
      { id: 'LE10', source: 'E06', target: 'E07', type: 'FS', lagDays: 0 },

      // Einkauf & Beschaffung (parallel zu Detailengineering)
      { id: 'LP01', source: 'E02', target: 'P01', type: 'FS', lagDays: 0 },
      { id: 'LP02', source: 'E03', target: 'P02', type: 'FS', lagDays: 0 },
      { id: 'LP03', source: 'E04', target: 'P03', type: 'FS', lagDays: 0 },
      { id: 'LP04', source: 'E06', target: 'P03', type: 'FS', lagDays: 0 },
      { id: 'LP05', source: 'E05', target: 'P04', type: 'FS', lagDays: 0 },
      { id: 'LP06', source: 'P01', target: 'P05', type: 'FS', lagDays: 0 },
      { id: 'LP07', source: 'P02', target: 'P06', type: 'FS', lagDays: 0 },

      // Fertigung & FAT
      { id: 'LF01', source: 'P03', target: 'F01', type: 'FS', lagDays: 0 },
      { id: 'LF02', source: 'E07', target: 'F01', type: 'FS', lagDays: 0 },
      { id: 'LF03', source: 'P03', target: 'F02', type: 'FS', lagDays: 0 },
      { id: 'LF04', source: 'E07', target: 'F02', type: 'FS', lagDays: 0 },
      { id: 'LF05', source: 'P03', target: 'F03', type: 'FS', lagDays: 0 },
      { id: 'LF06', source: 'E07', target: 'F03', type: 'FS', lagDays: 0 },
      { id: 'LF07', source: 'P04', target: 'F04', type: 'FS', lagDays: 0 },
      { id: 'LF08', source: 'E05', target: 'F04', type: 'FS', lagDays: 0 },
      { id: 'LF09', source: 'F01', target: 'F05', type: 'FS', lagDays: 0 },
      { id: 'LF10', source: 'F03', target: 'F05', type: 'FS', lagDays: 0 },
      { id: 'LF11', source: 'P06', target: 'F06', type: 'FS', lagDays: 0 },
      { id: 'LF12', source: 'F04', target: 'F06', type: 'FS', lagDays: 0 },
      { id: 'LF13', source: 'F02', target: 'F06', type: 'FS', lagDays: 0 },

      // Tiefbau Anden & Seefracht/Auslieferung
      { id: 'LB01', source: 'E07', target: 'B01', type: 'FS', lagDays: 0 },
      { id: 'LB02', source: 'A04', target: 'B01', type: 'FS', lagDays: 0 },
      { id: 'LB03', source: 'B01', target: 'B02', type: 'FS', lagDays: 0 },
      { id: 'LB04', source: 'E04', target: 'B02', type: 'FS', lagDays: 0 },
      { id: 'LL01', source: 'F05', target: 'L01', type: 'FS', lagDays: 0 },
      { id: 'LL02', source: 'F06', target: 'L01', type: 'FS', lagDays: 0 },
      { id: 'LL03', source: 'P05', target: 'L01', type: 'FS', lagDays: 0 },
      { id: 'LL04', source: 'L01', target: 'L02', type: 'FS', lagDays: 0 },
      { id: 'LL05', source: 'L02', target: 'L03', type: 'FS', lagDays: 0 },
      { id: 'LL06', source: 'B01', target: 'L03', type: 'FS', lagDays: 0 },

      // Montage, Seilzug & Inbetriebnahme
      { id: 'LM01', source: 'L03', target: 'M01', type: 'FS', lagDays: 0 },
      { id: 'LM02', source: 'B02', target: 'M01', type: 'FS', lagDays: 0 },
      { id: 'LM03', source: 'L03', target: 'M02', type: 'FS', lagDays: 0 },
      { id: 'LM04', source: 'B02', target: 'M02', type: 'FS', lagDays: 0 },
      { id: 'LM05', source: 'M01', target: 'M03', type: 'FS', lagDays: 0 },
      { id: 'LM06', source: 'M01', target: 'M04', type: 'FS', lagDays: 0 },
      { id: 'LM07', source: 'M02', target: 'M04', type: 'FS', lagDays: 0 },
      { id: 'LM08', source: 'M03', target: 'M05', type: 'FS', lagDays: 0 },
      { id: 'LM09', source: 'F04', target: 'M05', type: 'FS', lagDays: 0 },
      { id: 'LM10', source: 'M04', target: 'M06', type: 'FS', lagDays: 0 },
      { id: 'LM11', source: 'M05', target: 'M06', type: 'FS', lagDays: 0 },
      { id: 'LM12', source: 'M06', target: 'M07', type: 'FS', lagDays: 0 },
      { id: 'LM13', source: 'M07', target: 'M08', type: 'FS', lagDays: 0 }
    ],
    notes: [
      {
        id: 'anden-note-1',
        title: 'Wetterfenster Anden (4.200 m ü. M.)',
        content: 'Betonarbeiten (/B02) und Helikopter-Stützenmontage (/M02) müssen vor Einsetzen der Regenzeit im November abgeschlossen sein.\n\n- **Restpuffer** bis Projektende `2027-12-31`: **8 Kalendertage**\n- Abstimmung mit @Bauleitung Anden',
        color: '#3B82F6',
        pinned: true,
        tags: ['Hochgebirge', 'Wetterfenster', 'Kritisch'],
        taskIds: ['B02', 'M02'],
        createdAt: '2027-01-19 14:15',
        updatedAt: '2027-01-19 14:15'
      },
      {
        id: 'anden-note-2',
        title: 'Lieferengpass Frequenzumrichter (/P04)',
        content: '/P04 ist aktuell blockiert; kritischer Pfad läuft über `/E07 -> /F02 -> /F06 -> /L01 -> /L02 -> /L03 -> /M01 -> /M04 -> /M06 -> /M07 -> /M08`.\n\nBitte wöchentliches Lieferanten-Tracking durch @Einkauf Elektro.',
        color: '#F43F5E',
        pinned: true,
        tags: ['Engpass', 'Lieferkette', 'SIL-3'],
        taskIds: ['P04', 'F04', 'M05'],
        createdAt: '2027-03-14 09:40',
        updatedAt: '2027-03-14 09:40'
      },
      {
        id: 'anden-note-3',
        title: 'Abnahmeprotokoll & Reserveübergabe (/M08)',
        content: 'Für den Probebetrieb mit Lastfahrt (/M07) sind **EN 12929**-Nachweise und Bremsprüfberichte aus /F06 erforderlich.',
        color: '#10B981',
        pinned: false,
        tags: ['Abnahme', 'EN-12929'],
        taskIds: ['F06', 'M07', 'M08'],
        createdAt: '2027-04-02 11:05',
        updatedAt: '2027-04-02 11:05'
      }
    ]
  };
  const prefixIndex: Record<string, number> = { A: 1, E: 2, P: 3, F: 4, B: 5, L: 6, M: 7 };
  const subCounters: Record<string, number> = {};
  const priorityByCategory: Record<string, string> = {
    auftrag: 'high',
    projektierung: 'high',
    einkauf: 'urgent',
    fertigung: 'high',
    tiefbau: 'urgent',
    logistik: 'medium',
    montage: 'urgent'
  };
  return {
    ...rawPlan,
    tasks: rawPlan.tasks.map((t) => {
      const grp = t.id.charAt(0);
      const sec = prefixIndex[grp] ?? 9;
      subCounters[grp] = (subCounters[grp] ?? 0) + 1;
      const wbs = `${sec}.${subCounters[grp]}`;
      const priority = t['locked'] || t.id === 'P04' ? 'urgent' : (priorityByCategory[t.category ?? ''] ?? 'medium');
      const tags = [t.category ?? 'anden', ...(t['locked'] ? ['meilenstein'] : [])];
      return { ...t, wbs, priority, tags };
    })
  };
}

export function createAllDemoPlans(): Record<string, ProjectPlan> {
  return {
    [MONTAGE_PLAN_ID]: createMontageDemoPlan(),
    [PROJEKTPLAN_ID]: createProjektplanDemoPlan(),
    [UNSUPPORTED_PLAN_ID]: createUnsupportedReadOnlyDemoPlan(),
    [ROADMAP_PLAN_ID]: createEnterpriseRoadmapDemoPlan(),
    [ANDEN_SEILBAHN_PLAN_ID]: createAndenSeilbahnDemoPlan()
  };
}
