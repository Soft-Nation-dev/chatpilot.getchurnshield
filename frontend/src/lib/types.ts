export interface User {
  id: number
  phone: string
  full_name: string | null
  company_name: string
  company_id: number
  role: 'owner' | 'manager' | 'agent'
  status: 'active' | 'invited' | 'revoked'
  can_view_contact_phone: boolean
  created_at: string
  updated_at: string
  company: Company
}

export interface Company {
  id: number
  name: string
  phone: number
  email: string | null
  monthly_lead_quota: number | null
  daily_lead_limit: number | null
  is_bot_activated: boolean | null
  whatsapp_connection_status: boolean | null
  business_details: BusinessDetails | null
  account_status: 'active' | 'suspended'
  subscription_plan: string
  subscription_cycle: 'monthly' | 'six_months' | 'annual'
  subscription_status: 'pending' | 'trialing' | 'active' | 'past_due' | 'cancelled' | 'expired'
  subscription_started_at: string | null
  subscription_expires_at: string | null
  suspended_at: string | null
  suspension_reason: string | null
}

export interface Lead {
  id: number
  company_id: number
  name: string | null
  phone: number | null
  email: string | null
  website: string | null
  address: string | null
  source: string | null
  raw_text: string | null
  location_state: string | null
  status: string
  qual_score: number
  notes: string | null
  is_bot_activated: boolean
  contact_id: number | null
  last_contact_at: string | null
  created_at: string
  contact_operation?: ContactOperation | null
}

export type ChatState =
  | 'NEW'
  | 'QUALIFYING'
  | 'QUALIFIED'
  | 'INSPECTION_PENDING'
  | 'INSPECTION_BOOKED'
  | 'HUMAN_TAKEOVER'
  | 'CONCLUDED_CLOSED'
  | 'COLD_LEAD'

export type ReviewMode = 'ACTIVE' | 'SOFT_REVIEW' | 'HARD_TAKEOVER'

export interface AutomationEvent {
  id: number
  job_type: string
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'blocked' | 'retrying'
  attempt: number
  max_attempts: number
  error_message: string | null
  details: Record<string, unknown> | null
  started_at: string
  completed_at: string | null
}

export interface ChatStateTransition {
  id: number
  from_state: ChatState
  to_state: ChatState
  reason: string | null
  actor: string
  created_at: string
}

export interface ContactOperation {
  chat_state: ChatState
  state_changed_at: string
  state_change_reason: string | null
  follow_up_count: number
  follow_up_due_at: string | null
  needs_review: boolean
  automation_events: AutomationEvent[]
}

export interface LeadUsage {
  used: number
  quota: number
  remaining: number
  daily_used: number
  daily_limit: number
  daily_remaining: number
}

export interface BuyerFinderSettings {
  id: number
  company_id: number
  enabled: boolean
  shadow_mode: boolean
  target_states: string[]
  exclusivity_limit: number
  min_intent_score: number
  daily_outreach_limit: number
  global_enabled: boolean
  public_fallback_enabled: boolean
  public_discovery?: {
    mode: 'alongside'
    enabled: boolean
    credential_configured: boolean
    free_only: boolean
    scheduled: boolean
  }
  operating_mode: 'off' | 'shadow' | 'live'
  last_discovery_at: string | null
  last_scan_at: string | null
  sources: {
    connected_count: number
    healthy_count: number
    public_fallback_active: boolean
    accounts: Array<{
      id: number
      platform: 'facebook' | 'instagram'
      name: string | null
      username: string | null
      status: string
      last_scanned_at: string | null
      token_expires_at: string | null
      error: string | null
    }>
  }
}

export interface BuyerFinderCandidate {
  id: number
  status: 'shadow' | 'allocated' | 'contacted' | 'dismissed' | 'suppressed' | 'wrong_match'
  allocated_at: string
  contacted_at: string | null
  lead_id: number | null
  prospect: {
    name: string | null
    handle: string | null
    profile_url: string | null
    phone: string | number | null
  }
  channel: 'whatsapp' | 'instagram' | 'facebook'
  location_state: string | null
  intent_score: number
  intent_reason: string | null
  dm_script: string | null
  whatsapp_script: string | null
  comment: string
  post: {
    url: string
    caption: string | null
    property_type: string | null
    specific_location: string | null
    published_at: string | null
  }
  source: {
    type: 'connected_social' | 'public'
    name: string | null
    platform: 'facebook' | 'instagram'
  }
}

export interface BuyerFinderStatus {
  scan: {
    stage: 'queued' | 'starting' | 'discovering' | 'scanning' | 'qualifying' | 'retrying' | 'completed' | 'limited' | 'failed' | 'paused' | 'unavailable'
    active: boolean
    requested_at: string
    finished_at: string | null
    attempt: number
    max_attempts: number
    new_opportunities: number
    locations?: Array<{ state: string; posts: number; comments: number; cached: boolean; budget_deferred: boolean; errors: number }>
  } | null
  last_successful_scan: string | null
  queue: {
    waiting: number
    active: number
    delayed: number
    failed: number
  } | null
  sources: BuyerFinderSettings['sources']
  recent_runs: Array<{
    id: number
    kind: string
    status: 'running' | 'succeeded' | 'failed'
    attempt: number
    max_attempts: number
    summary: Record<string, unknown> | null
    error_message: string | null
    started_at: string
    completed_at: string | null
  }>
}

export interface BusinessDetails {
  description?: string
  industry?: string
  services?: string
  hours?: string
  tone?: string
}

export interface Contact {
  id: number
  name: string | null
  phone: number | null
  whatsapp_profile_name: string | null
  photo_url: string | null
  total_messages: number
  is_bot_activated: boolean | null
  is_replies_activated: boolean | null
  is_follow_up_sent: boolean
  needs_review: boolean
  contact_stop_date: string | null
  crm_appointment_id: string | null
  crm_appointment_at: string | null
  last_message_received: string
  chat_state: ChatState
  state_changed_at: string
  state_change_reason: string | null
  follow_up_count: number
  follow_up_due_at: string | null
  last_automated_message_at: string | null
  review_mode: ReviewMode
  last_human_message_at: string | null
  automation_events?: AutomationEvent[]
  messages?: Message[]
}

export interface Message {
  id: number
  contact_id: number
  message: string
  image_url: string | null
  sent_at: string
  author_type: 'human' | 'bot' | 'user_whatsapp'
  message_type: string | null
}

export interface DashboardStats {
  contacts_count: number
  messages_count: number
  bot_messages_count: number
  is_bot_activated: boolean
  whatsapp_connected: boolean
}

export interface PaginatedResponse<T> {
  data: T[]
  total: number
  page: number
  limit: number
  totalPages: number
}

export interface AuthTokens {
  access_token: string
  refresh_token: string
}
