import React, { useRef, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAccess } from '../../context/AccessProvider';
import { useAuth } from '@/providers/AuthProvider';
import { effectiveRole, isStudentOnly, resolveHomeRoute } from '@/lib/homeRoute';
import { rememberRedirectAfterLogin } from '@/lib/authHelpers';
import { isPlatformAdmin } from '@/lib/platformAdmin';

type Role = 'admin' | 'hod' | 'proctor' | 'teacher';

/** Every page behind RoleRoute is for teachers. `remember`: come back to this page after signing in. */
const ToTeacherLogin = ({ remember }: { remember: boolean }) => {
  useState(() => { if (remember) rememberRedirectAfterLogin(); }); // before <Navigate> changes the address
  return <Navigate to="/login?as=teacher" replace />;
};

export const RoleRoute: React.FC<{
  children: React.ReactNode;
  allow: Role[];
  /** /institute only: someone who signed up as "institute" and has no institute yet may open the page to create one. */
  allowNewInstituteOwner?: boolean;
  /**
   * a4ai's own pages (/admin/costs). REPLACES the `allow` check rather than adding to it: a platform admin gets in
   * whatever their institute role is — they may have none — and an institute admin WITHOUT the flag no longer gets in
   * at all, so they never see a page that would only answer 403. Signing in and the student rules are unchanged.
   */
  requirePlatformAdmin?: boolean;
}> = ({ children, allow, allowNewInstituteOwner, requirePlatformAdmin }) => {
  const { access, loading, error, refresh } = useAccess();
  const { role: signupRole, user } = useAuth();
  const location = useLocation();
  const wasSignedIn = useRef(false); // signing out here must not send the next person back to this page
  if (access) wasSignedIn.current = true;

  if (loading) return <div role="status" style={{ padding: 40, textAlign: 'center' }}>Loading…</div>;
  // Signed in, but the access check failed (offline / server error): offer a retry — sending a signed-in
  // user to /login would just bounce them back here.
  if (!access && error) {
    return (
      <div role="alert" style={{ padding: 40, textAlign: 'center' }}>
        <p style={{ fontWeight: 700 }}>We couldn't check your access.</p>
        <p style={{ marginTop: 4, fontSize: "0.875rem", color: '#64748b' }}>Check your internet connection and try again.</p>
        <button
          onClick={refresh}
          style={{ marginTop: 16, minHeight: 44, padding: '8px 20px', borderRadius: 12, background: '#0f172a', color: '#fff', fontWeight: 700 }}
        >
          Retry
        </button>
      </div>
    );
  }
  if (!access) return <ToTeacherLogin remember={!wasSignedIn.current && location.pathname + location.search !== '/dashboard'} />;
  if (allowNewInstituteOwner && access.primary_role === 'none' && effectiveRole(access, signupRole) === 'institute') {
    return <>{children}</>;
  }
  // On the teacher list without an institute = independent teacher: the personal teacher dashboard.
  // Everyone who isn't on the list is a student (lib/homeRoute.ts) and goes to the student dashboard.
  const role: Role = access.primary_role === 'none' ? 'teacher' : (access.primary_role as Role);
  const roleDenied = requirePlatformAdmin ? !isPlatformAdmin(user) : !allow.includes(role);
  if (isStudentOnly(access, signupRole) || roleDenied) {
    const target = resolveHomeRoute(access, signupRole);
    // Never redirect to the page we are already on (that renders a blank screen).
    if (target === location.pathname) {
      return <div style={{ padding: 40, textAlign: 'center' }}>You don't have access to this page.</div>;
    }
    return <Navigate to={target} replace />;
  }
  return <>{children}</>;
};
