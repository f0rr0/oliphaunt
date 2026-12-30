use std::sync::Arc;

use crate::config::OpenConfig;
use crate::error::{Error, Result};
use crate::protocol::{ProtocolRequest, ProtocolResponse};

/// Internal completion boundary for streamed protocol execution.
///
/// A callback failure is recoverable only when the adapter has independently
/// observed the request's `ReadyForQuery` boundary. Any transport/runtime
/// failure which cannot prove that boundary leaves the physical session state
/// unknown and must take precedence over the callback outcome.
pub(crate) enum ProtocolStreamOutcome {
    ReadyForQuery(Result<()>),
    SessionStateUnknown(Error),
}

pub(crate) trait NativeRuntime: Send + Sync + 'static {
    fn open(&self, config: OpenConfig) -> Result<Box<dyn EngineSession>>;
}

pub(crate) trait EngineSession: Send + 'static {
    #[cfg(any(feature = "desktop", test))]
    fn connection_string(&self) -> Option<String> {
        None
    }

    fn cancel_handle(&self) -> Option<Arc<dyn EngineCancel>> {
        None
    }

    fn exec_protocol_raw(&mut self, request: ProtocolRequest) -> Result<ProtocolResponse>;

    fn exec_protocol_raw_stream(
        &mut self,
        request: ProtocolRequest,
        on_chunk: &mut dyn FnMut(&[u8]) -> Result<()>,
    ) -> ProtocolStreamOutcome {
        match self.exec_protocol_raw(request) {
            Ok(response) => ProtocolStreamOutcome::ReadyForQuery(on_chunk(response.as_bytes())),
            Err(error) => ProtocolStreamOutcome::SessionStateUnknown(error),
        }
    }

    fn backup(&mut self) -> Result<Vec<u8>> {
        Err(Error::Engine(
            "physical backup is not supported by this runtime".into(),
        ))
    }

    fn backup_to(&mut self, writer: &mut dyn std::io::Write) -> Result<()> {
        writer
            .write_all(&self.backup()?)
            .map_err(|error| Error::Engine(error.to_string()))
    }

    fn close(&mut self) -> Result<()> {
        Ok(())
    }
}

pub(crate) trait EngineCancel: Send + Sync + 'static {
    // Snapshot the broker request at admission, before dispatching control I/O
    // to another thread. Direct backends have no per-request identity.
    fn capture_request(&self) -> Result<Option<u64>> {
        Ok(None)
    }

    fn cancel(&self, request: Option<u64>) -> Result<()>;
}

#[cfg(test)]
mod tests {
    use super::*;

    struct StubSession {
        fail: bool,
    }

    impl EngineSession for StubSession {
        fn exec_protocol_raw(&mut self, request: ProtocolRequest) -> Result<ProtocolResponse> {
            if self.fail {
                Err(Error::Engine("transport failed".into()))
            } else {
                Ok(ProtocolResponse::new(request.as_bytes()))
            }
        }
    }

    #[test]
    fn default_session_contract_preserves_stream_outcomes_and_optional_capabilities() {
        let mut session = StubSession { fail: false };
        assert_eq!(session.connection_string(), None);
        assert!(session.cancel_handle().is_none());
        assert!(session.close().is_ok());
        assert_eq!(
            session.backup().unwrap_err().to_string(),
            "physical backup is not supported by this runtime"
        );

        let mut chunk = Vec::new();
        let outcome =
            session.exec_protocol_raw_stream(ProtocolRequest::new([1, 2, 3]), &mut |bytes| {
                chunk.extend_from_slice(bytes);
                Ok(())
            });
        assert!(matches!(
            outcome,
            ProtocolStreamOutcome::ReadyForQuery(Ok(()))
        ));
        assert_eq!(chunk, [1, 2, 3]);

        session.fail = true;
        let outcome = session.exec_protocol_raw_stream(ProtocolRequest::new([]), &mut |_| {
            panic!("transport failure must not invoke the callback")
        });
        assert!(matches!(
            outcome,
            ProtocolStreamOutcome::SessionStateUnknown(_)
        ));
    }
}
