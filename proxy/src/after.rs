//! Work that may go on after the app has its answer.
//!
//! Lambda freezes the proxy once a call is over, so sending usage used to hold
//! the answer up. As a Lambda extension (see `lambda`) we are given time after
//! the answer instead. This keeps count of what is still going on, so the
//! extension knows when it can send what is left and let Lambda freeze us.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use tokio::sync::watch;

#[derive(Debug, Default, Clone, Copy)]
struct Count {
    /// Calls received so far.
    calls: u64,
    /// Pieces of work not finished yet.
    open: usize,
}

#[derive(Clone)]
pub struct After {
    on: Arc<AtomicBool>,
    count: Arc<watch::Sender<Count>>,
}

impl Default for After {
    fn default() -> Self {
        Self { on: Arc::default(), count: Arc::new(watch::Sender::new(Count::default())) }
    }
}

/// Some work in progress, until it is dropped.
pub struct Busy(After);

impl Drop for Busy {
    fn drop(&mut self) {
        self.0.count.send_modify(|c| c.open -= 1);
    }
}

impl After {
    /// From now on there is time after the answer.
    pub fn enable(&self) {
        self.on.store(true, Ordering::Relaxed);
    }

    pub fn on(&self) -> bool {
        self.on.load(Ordering::Relaxed)
    }

    /// A call arrived.
    pub fn call(&self) -> Busy {
        self.count.send_modify(|c| *c = Count { calls: c.calls + 1, open: c.open + 1 });
        Busy(self.clone())
    }

    /// Other work, part of a call or started by one.
    pub fn work(&self) -> Busy {
        self.count.send_modify(|c| c.open += 1);
        Busy(self.clone())
    }

    /// Waits until call number `n` has arrived.
    pub async fn arrived(&self, n: u64) {
        let _ = self.count.subscribe().wait_for(|c| c.calls >= n).await;
    }

    pub fn calls(&self) -> u64 {
        self.count.borrow().calls
    }

    /// Waits until nothing is going on.
    pub async fn idle(&self) {
        let _ = self.count.subscribe().wait_for(|c| c.open == 0).await;
    }
}
