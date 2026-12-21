// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal Hyperlane mailbox interface used for cross-chain credit messages.
interface IMailbox {
    function dispatch(
        uint32 destinationDomain,
        bytes32 recipientAddress,
        bytes calldata messageBody
    ) external payable returns (bytes32);

    function quoteDispatch(
        uint32 destinationDomain,
        bytes32 recipientAddress,
        bytes calldata messageBody
    ) external view returns (uint256);
}

/// @title ProofPaymaster
/// @notice Prepaid proof credits for ZK-Mesh x GAINZ agent wallets.
///         Agents pay for proof settlement locally or receive credits through a
///         Hyperlane mailbox handle() callback from another chain.
contract ProofPaymaster {
    IMailbox public immutable mailbox;
    uint32 public immutable localDomain;
    address public owner;
    uint256 public pricePerProof;

    mapping(uint32 => bytes32) public remotePaymasters;
    mapping(address => uint256) public credits;
    mapping(bytes32 => bool) public settledProofs;

    event ProofPaid(bytes32 indexed proofId, address indexed agent, uint256 amount);
    event CreditConsumed(bytes32 indexed proofId, address indexed agent, uint256 amount);
    event CrossChainCredit(uint32 indexed origin, bytes32 indexed sender, address indexed agent, uint256 amount);
    event RemotePaymasterSet(uint32 indexed domain, bytes32 remote);
    event Withdrawn(address indexed to, uint256 amount);

    error NotOwner();
    error NotMailbox();
    error UntrustedRemote(uint32 origin, bytes32 sender);
    error InvalidAmount();
    error InsufficientPayment(uint256 sent, uint256 required);
    error ProofAlreadySettled(bytes32 proofId);
    error InsufficientCredit(address agent, uint256 available, uint256 required);
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address mailbox_, uint32 localDomain_, uint256 pricePerProof_) {
        if (mailbox_ == address(0) || pricePerProof_ == 0) revert InvalidAmount();
        mailbox = IMailbox(mailbox_);
        localDomain = localDomain_;
        pricePerProof = pricePerProof_;
        owner = msg.sender;
    }

    function setRemotePaymaster(uint32 domain, bytes32 remote) external onlyOwner {
        if (remote == bytes32(0)) revert InvalidAmount();
        remotePaymasters[domain] = remote;
        emit RemotePaymasterSet(domain, remote);
    }

    function setPricePerProof(uint256 nextPrice) external onlyOwner {
        if (nextPrice == 0) revert InvalidAmount();
        pricePerProof = nextPrice;
    }

    /// @notice Pay for one proof settlement directly.
    function payForProof(bytes32 proofId) external payable {
        if (msg.value < pricePerProof) revert InsufficientPayment(msg.value, pricePerProof);
        if (settledProofs[proofId]) revert ProofAlreadySettled(proofId);
        settledProofs[proofId] = true;
        emit ProofPaid(proofId, msg.sender, msg.value);
    }

    /// @notice Consume prepaid credits for a proof settled by the relayer.
    function consumeCredit(address agent, bytes32 proofId) external onlyOwner {
        if (settledProofs[proofId]) revert ProofAlreadySettled(proofId);
        uint256 available = credits[agent];
        if (available < pricePerProof) {
            revert InsufficientCredit(agent, available, pricePerProof);
        }
        credits[agent] = available - pricePerProof;
        settledProofs[proofId] = true;
        emit CreditConsumed(proofId, agent, pricePerProof);
    }

    /// @notice Send this paymaster's address as a Hyperlane message so a remote
    ///         paymaster can credit an agent on this domain.
    function requestRemoteCredit(
        address agent,
        uint256 amount
    ) external payable returns (bytes32 messageId) {
        if (agent == address(0) || amount == 0) revert InvalidAmount();
        uint32 destination = localDomain == 0 ? 1 : 0;
        bytes memory body = abi.encode(agent, amount);
        uint256 fee = mailbox.quoteDispatch(destination, remotePaymasters[destination], body);
        if (msg.value < fee) revert InsufficientPayment(msg.value, fee);
        messageId = mailbox.dispatch{value: fee}(
            destination,
            remotePaymasters[destination],
            body
        );
    }

    /// @notice Hyperlane Mailbox callback. Credits an agent after a message from
    ///         the trusted paymaster on the origin domain is delivered.
    function handle(
        uint32 _origin,
        bytes32 _sender,
        bytes calldata _message
    ) external payable {
        if (msg.sender != address(mailbox)) revert NotMailbox();
        if (remotePaymasters[_origin] == bytes32(0) || remotePaymasters[_origin] != _sender) {
            revert UntrustedRemote(_origin, _sender);
        }
        (address agent, uint256 amount) = abi.decode(_message, (address, uint256));
        if (agent == address(0) || amount == 0) revert InvalidAmount();
        credits[agent] += amount;
        emit CrossChainCredit(_origin, _sender, agent, amount);
    }

    function withdraw(address payable to) external onlyOwner {
        if (to == address(0)) revert InvalidAmount();
        uint256 balance = address(this).balance;
        (bool ok, ) = to.call{value: balance}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(to, balance);
    }

    receive() external payable {}
}
