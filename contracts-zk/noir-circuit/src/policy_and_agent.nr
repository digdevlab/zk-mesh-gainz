use std::hash::poseidon::bn254::{hash_3, hash_4};

// Domain separators keep recipient hashes and state hashes in different domains.
global ZK_MESH_DOMAIN: Field = 0x5a4b4d455348; // ASCII "ZKMESH"
global GAINZ_STATE_DOMAIN: Field = 0x4741494e5a; // ASCII "GAINZ"

// GAINZ policy guard + atomic agent-state transition.
//
// Public values:
//   agent_id_hash          - stable identifier of the agent wallet.
//   allowlist_root         - Poseidon hash of four allowed recipient hashes.
//   state_commitment       - Poseidon commitment to the current spend state.
//   next_state_commitment  - Poseidon commitment to the state after this payment.
//
// Private values:
//   spent_in_window        - amount already spent in the current risk window.
//   tx_amount              - amount of this transfer.
//   per_tx_cap             - GAINZ per-transaction limit.
//   daily_cap              - GAINZ daily/window limit.
//   nonce                  - monotonic state counter; prevents proof replay.
//   recipient_hi/_lo       - recipient identifier split into two field elements.
//   allowlist              - four private recipient hashes committed by allowlist_root.
//
// State layout: hash_4([spent, nonce, agent_id_hash, GAINZ_STATE_DOMAIN]).
fn state_digest(spent: Field, nonce: Field, agent_id_hash: Field) -> Field {
    hash_4([spent, nonce, agent_id_hash, GAINZ_STATE_DOMAIN])
}

fn recipient_digest(recipient_hi: Field, recipient_lo: Field) -> Field {
    hash_3([recipient_hi, recipient_lo, ZK_MESH_DOMAIN])
}

fn main(
    agent_id_hash: pub Field,
    allowlist_root: pub Field,
    state_commitment: pub Field,
    next_state_commitment: pub Field,

    spent_in_window: u64,
    tx_amount: u64,
    per_tx_cap: u64,
    daily_cap: u64,
    nonce: u64,
    recipient_hi: Field,
    recipient_lo: Field,
    allowlist: [Field; 4],
) {
    // GAINZ Rule #1: the transfer must be positive and must fit the per-tx cap.
    assert(tx_amount > 0);
    assert(tx_amount <= per_tx_cap);

    // GAINZ Rule #6: the recipient must be on the private allowlist.
    // The public root commits to the private allowlist; each leaf is
    // hash_3([recipient_hi, recipient_lo, ZK_MESH_DOMAIN]).
    assert(hash_4(allowlist) == allowlist_root);
    let recipient = recipient_digest(recipient_hi, recipient_lo);
    let mut allowed = false;
    for i in 0..4 {
        if allowlist[i] == recipient {
            allowed = true;
        }
    }
    assert(allowed);

    // GAINZ Rule #8: the window total after this transfer must fit the daily cap.
    let next_spent = spent_in_window + tx_amount;
    assert(next_spent <= daily_cap);

    // Atomic state transition: old state -> new state, chained by the nonce.
    assert(state_digest(spent_in_window as Field, nonce as Field, agent_id_hash) == state_commitment);
    assert(state_digest(next_spent as Field, (nonce + 1) as Field, agent_id_hash) == next_state_commitment);
}

#[test]
fn accepts_valid_transition() {
    let agent_id_hash: Field = 0x123456;
    let allowlist = [
        recipient_digest(11, 12),
        recipient_digest(21, 22),
        recipient_digest(31, 32),
        recipient_digest(41, 42),
    ];
    let allowlist_root = hash_4(allowlist);
    let state_commitment = state_digest(0, 0, agent_id_hash);
    let next_state_commitment = state_digest(25, 1, agent_id_hash);

    main(
        agent_id_hash,
        allowlist_root,
        state_commitment,
        next_state_commitment,
        0,
        25,
        30,
        100,
        0,
        21,
        22,
        allowlist,
    );
}

#[test]
fn accepts_exact_daily_cap() {
    let agent_id_hash: Field = 7;
    let allowlist = [
        recipient_digest(1, 2),
        recipient_digest(3, 4),
        recipient_digest(5, 6),
        recipient_digest(7, 8),
    ];
    let allowlist_root = hash_4(allowlist);
    let state_commitment = state_digest(40, 9, agent_id_hash);
    let next_state_commitment = state_digest(100, 10, agent_id_hash);

    main(
        agent_id_hash,
        allowlist_root,
        state_commitment,
        next_state_commitment,
        40,
        60,
        60,
        100,
        9,
        7,
        8,
        allowlist,
    );
}

#[test(should_fail)]
fn rejects_zero_amount() {
    let agent_id_hash: Field = 7;
    let allowlist = [
        recipient_digest(1, 2),
        recipient_digest(3, 4),
        recipient_digest(5, 6),
        recipient_digest(7, 8),
    ];
    let allowlist_root = hash_4(allowlist);

    main(
        agent_id_hash,
        allowlist_root,
        state_digest(0, 0, agent_id_hash),
        state_digest(0, 1, agent_id_hash),
        0,
        0,
        10,
        100,
        0,
        1,
        2,
        allowlist,
    );
}

#[test(should_fail)]
fn rejects_amount_over_per_tx_cap() {
    let agent_id_hash: Field = 7;
    let allowlist = [
        recipient_digest(1, 2),
        recipient_digest(3, 4),
        recipient_digest(5, 6),
        recipient_digest(7, 8),
    ];
    let allowlist_root = hash_4(allowlist);

    main(
        agent_id_hash,
        allowlist_root,
        state_digest(0, 0, agent_id_hash),
        state_digest(11, 1, agent_id_hash),
        0,
        11,
        10,
        100,
        0,
        1,
        2,
        allowlist,
    );
}

#[test(should_fail)]
fn rejects_recipient_not_in_allowlist() {
    let agent_id_hash: Field = 7;
    let allowlist = [
        recipient_digest(1, 2),
        recipient_digest(3, 4),
        recipient_digest(5, 6),
        recipient_digest(7, 8),
    ];
    let allowlist_root = hash_4(allowlist);

    main(
        agent_id_hash,
        allowlist_root,
        state_digest(0, 0, agent_id_hash),
        state_digest(5, 1, agent_id_hash),
        0,
        5,
        10,
        100,
        0,
        99,
        100,
        allowlist,
    );
}

#[test(should_fail)]
fn rejects_amount_over_daily_cap() {
    let agent_id_hash: Field = 7;
    let allowlist = [
        recipient_digest(1, 2),
        recipient_digest(3, 4),
        recipient_digest(5, 6),
        recipient_digest(7, 8),
    ];
    let allowlist_root = hash_4(allowlist);

    main(
        agent_id_hash,
        allowlist_root,
        state_digest(95, 4, agent_id_hash),
        state_digest(105, 5, agent_id_hash),
        95,
        10,
        10,
        100,
        4,
        1,
        2,
        allowlist,
    );
}

#[test(should_fail)]
fn rejects_wrong_state_commitment() {
    let agent_id_hash: Field = 7;
    let allowlist = [
        recipient_digest(1, 2),
        recipient_digest(3, 4),
        recipient_digest(5, 6),
        recipient_digest(7, 8),
    ];
    let allowlist_root = hash_4(allowlist);

    main(
        agent_id_hash,
        allowlist_root,
        state_digest(0, 0, agent_id_hash),
        state_digest(5, 2, agent_id_hash),
        0,
        5,
        10,
        100,
        0,
        1,
        2,
        allowlist,
    );
}
