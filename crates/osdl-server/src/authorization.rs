//! One request boundary for listener authority and stream lifetime.
pub(crate) mod info;
pub(crate) mod lease;
pub(crate) mod stream;
use crate::account::AccountAuth;
use lease::Resource;

use tonic::{Request, Status};
#[derive(Clone, Default)]
pub enum Authorizer {
    #[default]
    Local,
    /// Filesystem- or capability-protected local administrator endpoint.
    ProtectedLocal,
    /// The caller must terminate mutually authenticated control-plane TLS.
    ControlPlane,
    Account(AccountAuth),
    PublicKey(crate::public_key::PublicKeyAuth),
}
#[derive(Clone, Copy)]
pub(crate) enum Permission {
    Read,
    Operate,
    Shutdown,
}
impl Authorizer {
    pub(crate) fn authorize<T>(
        &self,
        request: &Request<T>,
        permission: Permission,
    ) -> Result<Option<Resource>, Status> {
        self.evaluate(request, permission).map(|(lease, _)| lease)
    }

    pub(crate) fn authorize_lab_profile_read<T>(
        &self,
        request: &Request<T>,
    ) -> Result<(Option<Resource>, bool), Status> {
        self.evaluate(request, Permission::Read)
    }

    pub(crate) fn authorize_lab_profile_update<T>(
        &self,
        request: &Request<T>,
    ) -> Result<Option<Resource>, Status> {
        self.authorize_writable(request, "laboratory profile update denied")
    }

    pub(crate) fn authorize_admin<T>(
        &self,
        request: &Request<T>,
    ) -> Result<Option<Resource>, Status> {
        self.authorize_writable(request, "administrator access required")
    }

    fn authorize_writable<T>(
        &self,
        request: &Request<T>,
        denied_message: &'static str,
    ) -> Result<Option<Resource>, Status> {
        let (lease, writable) = self.evaluate(request, Permission::Read)?;
        if !writable {
            return Err(Status::permission_denied(denied_message));
        }
        Ok(lease)
    }

    pub(crate) fn lab_members(&self) -> Vec<osdl_proto::v1::LabMember> {
        match self {
            Self::Account(auth) => auth.lab_members(),
            _ => Vec::new(),
        }
    }

    fn evaluate<T>(
        &self,
        request: &Request<T>,
        permission: Permission,
    ) -> Result<(Option<Resource>, bool), Status> {
        match self {
            Self::Local => Ok((None, false)),
            Self::ProtectedLocal => Ok((None, true)),
            Self::ControlPlane => match permission {
                Permission::Shutdown => {
                    Err(Status::permission_denied("local_administrator_required"))
                }
                _ => Ok((None, false)),
            },
            Self::PublicKey(auth) => Ok((Some(auth.authorize(request, permission)?), false)),
            Self::Account(auth) => auth.authorize(request, permission),
        }
    }
}
