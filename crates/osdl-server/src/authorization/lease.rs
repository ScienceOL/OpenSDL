use crate::account::{Identity, Principal};
use osdl_auth::now;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, Weak};
use tokio::sync::watch;
type Registry = Mutex<HashMap<Principal, Weak<Lease>>>;
pub(super) fn expiry_status(grant: bool, deadline: u64) -> tonic::Status {
    if grant {
        crate::public_key::status(if deadline == 0 {
            "grant_revoked"
        } else {
            "grant_expired"
        })
    } else if deadline == 0 {
        crate::account::AuthError::Revoked.status()
    } else {
        crate::account::AuthError::Expired.status()
    }
}
#[derive(Clone, Default, Debug)]
pub(crate) struct Leases(Arc<Registry>);
#[derive(Debug)]
pub(crate) struct Lease {
    account: Option<(String, Principal)>,
    deadline: watch::Sender<u64>,
    registry: Weak<Registry>,
    active: std::sync::atomic::AtomicUsize,
    drained: tokio::sync::Notify,
}
impl Leases {
    pub fn acquire(&self, identity: &Identity) -> Arc<Lease> {
        let mut registry = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let existing = registry.get(&identity.principal).and_then(Weak::upgrade);
        if existing
            .as_ref()
            .is_some_and(|lease| *lease.deadline.borrow() > now())
        {
            return existing.expect("live lease");
        }
        let lease = Arc::new(Lease {
            account: Some((identity.subject.clone(), identity.principal.clone())),
            deadline: watch::channel(identity.expires_at).0,
            registry: Arc::downgrade(&self.0),
            active: Default::default(),
            drained: Default::default(),
        });
        registry.insert(identity.principal.clone(), Arc::downgrade(&lease));
        drop(registry);
        drop(existing);
        lease
    }
    pub fn renew(&self, identity: &Identity) {
        let lease = self
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&identity.principal)
            .and_then(Weak::upgrade);
        if let Some(lease) = lease {
            lease.deadline.send_if_modified(|expiry| {
                if *expiry > now() && identity.expires_at > *expiry {
                    *expiry = identity.expires_at;
                    true
                } else {
                    false
                }
            });
        }
    }
    /// Invalidate only this member's leases and return the outstanding owners to drain.
    pub(crate) fn revoke_all(&self) -> Vec<Arc<Lease>> {
        let leases: Vec<_> = self
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .filter_map(Weak::upgrade)
            .collect();
        for lease in &leases {
            lease.revoke();
        }
        leases
    }
    pub(crate) fn has_active(&self) -> bool {
        let current = now();
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .filter_map(Weak::upgrade)
            .any(|lease| {
                *lease.deadline.borrow() > current
                    && lease.active.load(std::sync::atomic::Ordering::SeqCst) > 0
            })
    }
    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.0.lock().unwrap().len()
    }
}
impl Drop for Lease {
    fn drop(&mut self) {
        if let (Some(registry), Some((_, principal))) =
            (self.registry.upgrade(), self.account.as_ref())
        {
            let mut registry = registry.lock().unwrap_or_else(|e| e.into_inner());
            if registry
                .get(principal)
                .is_some_and(|entry| std::ptr::eq(entry.as_ptr(), self))
            {
                registry.remove(principal);
            }
        }
    }
}
impl Lease {
    pub(crate) fn grant(expiry: u64) -> Arc<Self> {
        Arc::new(Self {
            account: None,
            registry: Weak::new(),
            deadline: watch::channel(expiry).0,
            active: Default::default(),
            drained: Default::default(),
        })
    }
    pub(crate) fn revoke(&self) -> bool {
        self.deadline.send_replace(0) != 0
    }
    pub(crate) fn is_drained(&self) -> bool {
        self.active.load(std::sync::atomic::Ordering::SeqCst) == 0
    }
    pub(crate) fn resource(self: &Arc<Self>) -> Result<Resource, tonic::Status> {
        self.active
            .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let resource = Resource(self.clone());
        self.check_current()?;
        Ok(resource)
    }
    pub(crate) fn check_current(&self) -> Result<(), tonic::Status> {
        if *self.deadline.borrow() <= now() {
            return Err(self.expiry_status());
        }
        Ok(())
    }
    pub(crate) async fn drained(&self) {
        loop {
            let notified = self.drained.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if self.is_drained() {
                return;
            }
            notified.await;
        }
    }
    pub(crate) fn is_grant(&self) -> bool {
        self.account.is_none()
    }
    pub(crate) fn audit_account(&self, operation: &str, target: impl std::fmt::Debug) {
        if let Some((subject, principal)) = &self.account {
            log::info!(
                target: "opensdl::account_audit",
                "operation={operation} subject={subject:?} device={} generation={} installation={} target={target:?}",
                principal.device_id,
                principal.device_generation,
                principal.installation_id,
            );
        }
    }
    pub(crate) fn expiry_status(&self) -> tonic::Status {
        expiry_status(self.is_grant(), *self.deadline.borrow())
    }
    /// A deadline observer does not own the authorization lease or its registry entry.
    pub(crate) fn deadline(&self) -> watch::Receiver<u64> {
        self.deadline.subscribe()
    }
    pub async fn expired(&self) {
        let mut deadline = self.deadline.subscribe();
        loop {
            let expiry = *deadline.borrow_and_update();
            let duration = (std::time::UNIX_EPOCH + std::time::Duration::from_secs(expiry))
                .duration_since(std::time::SystemTime::now())
                .unwrap_or_default();
            if duration.is_zero() {
                return;
            }
            tokio::select! {
                biased;
                _ = deadline.changed() => {},
                _ = tokio::time::sleep(duration) => {},
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn identity(seconds: u64) -> Identity {
        Identity {
            subject: "account-owner".into(),
            principal: Principal {
                device_id: uuid::Uuid::new_v4(),
                device_generation: 1,
                installation_id: uuid::Uuid::new_v4(),
            },
            scope: crate::account::Scope::Read,
            expires_at: osdl_auth::now() + seconds,
        }
    }
    #[tokio::test]
    async fn renewed_stream_lives_then_expires_and_releases_registry() {
        let registry = Leases::default();
        let mut id = identity(2);
        let lease = registry.acquire(&id);
        assert_eq!(registry.len(), 1);
        id.expires_at += 2;
        registry.renew(&id);
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(2100), lease.expired())
                .await
                .is_err()
        );
        tokio::time::timeout(std::time::Duration::from_secs(2), lease.expired())
            .await
            .unwrap();
        drop(lease);
        assert_eq!(registry.len(), 0);
    }
    #[tokio::test]
    async fn different_generation_cannot_extend_or_resurrect_expired_stream() {
        let registry = Leases::default();
        let mut id = identity(0);
        let lease = registry.acquire(&id);
        id.expires_at += 300;
        id.principal.device_generation += 1;
        registry.renew(&id);
        tokio::time::timeout(std::time::Duration::from_millis(30), lease.expired())
            .await
            .unwrap();
        id.principal.device_generation -= 1;
        registry.renew(&id);
        tokio::time::timeout(std::time::Duration::from_millis(30), lease.expired())
            .await
            .unwrap();
    }
    #[tokio::test]
    async fn a_different_device_generation_or_installation_cannot_renew_a_live_lease() {
        let registry = Leases::default();
        let id = identity(1);
        let lease = registry.acquire(&id);
        for field in 0..3 {
            let mut other = id.clone();
            other.expires_at += 299;
            match field {
                0 => other.principal.device_generation += 1,
                1 => other.principal.device_id = uuid::Uuid::new_v4(),
                _ => other.principal.installation_id = uuid::Uuid::new_v4(),
            }
            registry.renew(&other);
        }
        tokio::time::timeout(std::time::Duration::from_secs(2), lease.expired())
            .await
            .unwrap();
    }
    #[test]
    fn completed_history_does_not_grow_active_lease_registry() {
        let registry = Leases::default();
        let start = std::time::Instant::now();
        for _ in 0..10000 {
            drop(registry.acquire(&identity(300)));
        }
        assert_eq!(registry.len(), 0);
        let history = start.elapsed();
        let start = std::time::Instant::now();
        let active: Vec<_> = (0..1000)
            .map(|_| registry.acquire(&identity(300)))
            .collect();
        assert_eq!(registry.len(), 1000);
        drop(active);
        assert_eq!(registry.len(), 0);
        println!(
            "PERF completed_10000_leases_us={} active_1000_create_drop_us={} retained_entries={}",
            history.as_micros(),
            start.elapsed().as_micros(),
            registry.len()
        );
    }
}

#[derive(Debug)]
pub(crate) struct Resource(Arc<Lease>);
impl Drop for Resource {
    fn drop(&mut self) {
        if self
            .0
            .active
            .fetch_sub(1, std::sync::atomic::Ordering::SeqCst)
            == 1
        {
            self.0.drained.notify_waiters();
        }
    }
}
#[tokio::test]
async fn revoked_lease_refuses_new_resource_owner() {
    let lease = Lease::grant(osdl_auth::now() + 300);
    lease.revoke();
    assert!(lease.resource().is_err());
}

impl std::ops::Deref for Resource {
    type Target = Arc<Lease>;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
