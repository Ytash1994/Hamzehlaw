export type MojServiceTrack =
  | 'civil_lawsuit'
  | 'execution_case'
  | 'pleading_submission'
  | 'appeal_filing'
  | 'civil_motion'
  | 'judgment_tarseem'
  | 'notary_notifications';

export type MojFilingStatus =
  | 'draft'
  | 'ready_to_submit'
  | 'submitted_pending_review'
  | 'awaiting_payment'
  | 'accepted'
  | 'rejected_needs_fix';

export type ExecutionInstrumentType =
  | 'court_judgment'
  | 'cheque'
  | 'promissory_note'
  | 'notarized_deed';

export type AppealTrackType = 'civil_appeal' | 'criminal_appeal' | 'execution_appeal';

export type MotionCategoryType = 'linked_to_case' | 'independent_motion';

export type PleadingKind =
  | 'statement_of_claim'
  | 'defense_statement'
  | 'reply_pleading'
  | 'evidence_list'
  | 'closing_argument'
  | 'counterclaim'
  | 'procedural_memo';

export type NotaryServiceKind =
  | 'notary_poa'
  | 'legal_warning'
  | 'judicial_notification'
  | 'procedural_petition'
  | 'lift_warrant_kaf_talab';

export interface FilingChecklistItem {
  id: string;
  label: string;
  required: boolean;
  checked: boolean;
}

export interface MojFilingRecord {
  id: string;
  track: MojServiceTrack;
  title: string;
  status: MojFilingStatus;
  mojRequestNumber?: string;
  efawateercomRef?: string;
  courtName: string;
  courtGovernorate: string;
  caseNumber?: string;
  caseYear?: string;
  primaryPartyName: string;
  primaryPartyId?: string;
  primaryPartyRole: string;
  opposingPartyName: string;
  opposingPartyId?: string;
  lawyerName: string;
  poaNumber?: string;
  claimAmountJod?: number;
  estimatedFeesJod?: number;
  feesPaid?: boolean;
  // Track-specific metadata
  civilCaseCategory?: string;
  executionInstrumentType?: ExecutionInstrumentType;
  instrumentReference?: string;
  pleadingKind?: PleadingKind;
  appealTrack?: AppealTrackType;
  judgmentDate?: string;
  statutoryDeadlineDate?: string;
  motionCategory?: MotionCategoryType;
  motionSubject?: string;
  clerkApprovalNote?: string;
  tarseemVerifiedData?: boolean;
  notaryServiceKind?: NotaryServiceKind;
  // Tracking & attachments
  rejectionReason?: string;
  notes?: string;
  checklist: FilingChecklistItem[];
  createdAt: string;
  updatedAt: string;
}

export interface InquiryHearingRow {
  id: string;
  date: string;
  time: string;
  purpose: string;
  minutesSummary: string;
}

export interface InquiryNotificationRow {
  id: string;
  partyName: string;
  method: string;
  date: string;
  result: string;
}

export interface MojInquirySnapshot {
  id: string;
  caseNumber: string;
  caseYear: string;
  courtName: string;
  caseCategory: string;
  partiesSummary: string;
  currentStatus: string;
  lastCheckedAt: string;
  hearings: InquiryHearingRow[];
  notifications: InquiryNotificationRow[];
  motionsSummary: string;
  judgmentSummary: string;
  executionFileNumber?: string;
  executionSummary?: string;
}

export interface MojOfficialSource {
  index: number;
  id: string;
  title: string;
  url: string;
  sourceType: 'portal' | 'manual_pdf' | 'annual_report' | 'service_card';
  linkedTrack?: MojServiceTrack | 'inquiry' | 'matrix';
  keywords: string[];
  summary: string;
  conditions: string[];
  requiredDocs: string[];
  steps: string[];
  feesNote: string;
  timeframeNote: string;
}

export type Law2Section = 'overview' | 'filings' | 'inquiry' | 'manuals';
