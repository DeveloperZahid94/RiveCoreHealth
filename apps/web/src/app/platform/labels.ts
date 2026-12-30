import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { PlatformRole, TenantStatus, Theme } from '@rivecore/contracts';
import { Icon, type IconName } from '@rivecore/ui';
import { TranslatePipe } from '@rivecore/web-core';

export const STATUS_LABEL: Record<TenantStatus, string> = {
  trial: 'platform.status.trial', active: 'platform.status.active', past_due: 'platform.status.pastDue',
  read_only: 'platform.status.readOnly', suspended: 'platform.status.suspended', closed: 'platform.status.closed',
};
export const ROLE_LABEL: Record<PlatformRole, string> = {
  super_admin: 'platform.role.superAdmin', support: 'platform.role.support', billing: 'platform.role.billing',
};
export const PERSON_LABEL = { invited: 'platform.person.invited', active: 'platform.person.active', disabled: 'platform.person.disabled' };
export const THEME_LABEL: Record<Theme, string> = { teal: 'platform.theme.teal', indigo: 'platform.theme.indigo', forest: 'platform.theme.forest' };

/** What the audit log's action codes mean. An unknown code shows itself. */
export const ACTION_LABEL: Record<string, string> = {
  'clinic.created': 'platform.action.clinicCreated',
  'clinic.updated': 'platform.action.clinicUpdated',
  'clinic.subscription_changed': 'platform.action.subscriptionChanged',
  'clinic.status_changed': 'platform.action.statusChanged',
  'clinic.owner_password': 'platform.action.ownerPassword',
  'clinic.owner_invited': 'platform.action.ownerInvited',
  'plan.created': 'platform.action.planCreated',
  'plan.updated': 'platform.action.planUpdated',
  'admin.invited': 'platform.action.adminInvited',
  'admin.updated': 'platform.action.adminUpdated',
  'admin.two_step_reset': 'platform.action.twoStepReset',
  'admin.signed_out': 'platform.action.adminSignedOut',
  'auth.signed_in': 'platform.action.signedIn',
  'auth.signed_out': 'platform.action.signedOut',
  'auth.sign_in_failed': 'platform.action.signInFailed',
  'auth.locked': 'platform.action.locked',
  'auth.token_reused': 'platform.action.tokenReused',
  'auth.invitation_accepted': 'platform.action.invitationAccepted',
  'auth.password_reset': 'platform.action.passwordReset',
  'auth.password_changed': 'platform.action.passwordChanged',
  'auth.two_step_on': 'platform.action.twoStepOn',
  'auth.recovery_code_used': 'platform.action.recoveryCodeUsed',
  'auth.session_ended': 'platform.action.sessionEnded',
  'clinic.payment_recorded': 'platform.action.clinicPaymentRecorded',
  'clinic.backup_started': 'platform.action.clinicBackupStarted',
  'clinic.backup_downloaded': 'platform.action.clinicBackupDownloaded',
  'clinic.deleted': 'platform.action.clinicDeleted',
  'clinic.restored': 'platform.action.clinicRestored',
  'clinic.person_password': 'platform.action.personPassword',
  'clinic.delete_started': 'platform.action.deleteStarted',
  'clinic.delete_cancelled': 'platform.action.deleteCancelled',
  'service.stopped': 'platform.action.serviceStopped',
  'service.opened': 'platform.action.serviceOpened',
  'support.view_as': 'platform.action.supportViewAs',
  'database.read': 'platform.action.databaseRead',
  'database.changed': 'platform.action.databaseChanged',
  'support.asked': 'platform.action.supportAsked',
  'support.given': 'platform.action.supportGiven',
  'support.refused': 'platform.action.supportRefused',
  'support.opened': 'platform.action.supportOpened',
  'support.ended': 'platform.action.supportEnded',
  'ticket.answered': 'platform.action.ticketAnswered',
  'ticket.changed': 'platform.action.ticketChanged',
  'ticket.noted': 'platform.action.ticketNoted',
  'announcement.saved': 'platform.action.announcementSaved',
  'category.saved': 'platform.action.categorySaved',
  'medicine.saved': 'platform.action.medicineSaved',
  'site_template.saved': 'platform.action.siteTemplateSaved',
  'clinic.channel_saved': 'platform.action.channelSaved',
  'clinic.channel_tested': 'platform.action.channelTested',
  'clinic.website_given': 'platform.action.websiteGiven',
  'clinic.website_changed': 'platform.action.websiteChanged',
  'clinic.website_picture': 'platform.action.websitePicture',
  'auth.signed_out_everywhere': 'platform.action.signedOutEverywhere',
  'auth.two_step_off': 'platform.action.twoStepOff',
};

const LOOK: Record<TenantStatus, [kind: string, icon: IconName]> = {
  trial: ['info', 'info'], active: ['success', 'check'], past_due: ['warning', 'alert'],
  read_only: ['warning', 'lock'], suspended: ['danger', 'lock'], closed: ['', 'close'],
};

@Component({
  selector: 'rc-status-badge',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span [class]="'rc-badge rc-badge-' + look()[0]"><rc-icon [name]="look()[1]" />{{ label() | t }}</span>`,
})
export class StatusBadge {
  readonly status = input.required<TenantStatus>();
  protected readonly look = computed(() => LOOK[this.status()]);
  protected readonly label = computed(() => STATUS_LABEL[this.status()]);
}
