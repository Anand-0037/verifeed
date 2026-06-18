#![cfg_attr(not(test), no_std)]
#![cfg_attr(not(test), no_main)]
extern crate alloc;

// VeriFeed Contract v1.4
// x402 Settlement & Verifiable Receipt Primitive

use odra::prelude::*;
use odra::casper_types::U512;

#[odra::event]
pub struct SettlementEvent {
    pub service_id: String,
    pub consumer: Address,
    pub amount: U512,
    pub asset: String,
    pub price: u64,
    pub proof_hash: String,
    pub timestamp: u64,
}

#[odra::odra_error]
pub enum Error {
    Unauthorized = 1,
    DuplicateSettlement = 2,
}

#[odra::module(events = [SettlementEvent], errors = Error)]
pub struct VeriFeed {
    owner: Var<Address>,
    total_settlements: Var<u64>,
    reputation: Mapping<Address, u64>,
    processed_txs: Mapping<String, bool>,
}

#[odra::module]
impl VeriFeed {
    pub fn init(&mut self) {
        self.owner.set(self.env().caller());
        self.total_settlements.set(0);
    }

    pub fn record_settlement(
        &mut self,
        service_id: String,
        consumer: Address,
        amount: U512,
        asset: String,
        price: u64,
        proof_hash: String,
    ) {
        let owner = self.owner.get().expect("Owner not initialized");
        if self.env().caller() != owner {
            self.env().revert(Error::Unauthorized);
        }

        if self.processed_txs.get(&proof_hash).unwrap_or(false) {
            self.env().revert(Error::DuplicateSettlement);
        }
        self.processed_txs.set(&proof_hash, true);

        let current_rep = self.reputation.get(&consumer).unwrap_or(0);
        self.reputation.set(&consumer, current_rep + 1);

        let total = self.total_settlements.get().unwrap_or(0);
        self.total_settlements.set(total + 1);

        self.env().emit_event(SettlementEvent {
            service_id,
            consumer,
            amount,
            asset,
            price,
            proof_hash,
            timestamp: self.env().get_block_time(),
        });
    }

    pub fn get_reputation(&self, consumer: Address) -> u64 {
        self.reputation.get(&consumer).unwrap_or(0)
    }

    pub fn get_total_settlements(&self) -> u64 {
        self.total_settlements.get().unwrap_or(0)
    }
}
