// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AgentMarketplace
/// @notice Marketplace for agent skills and proofs with a fixed 80/20 split:
///         80% to the seller, 20% to the protocol treasury.
contract AgentMarketplace {
    struct Listing {
        address seller;
        uint256 price;
        string metadataUri;
        bool active;
    }

    uint256 public constant SELLER_BPS = 8000;
    uint256 public constant TREASURY_BPS = 2000;
    uint256 public constant BPS_DENOMINATOR = 10_000;

    address public owner;
    address public treasury;
    mapping(bytes32 => Listing) public listings;
    uint256 private _locked;

    event ListingCreated(bytes32 indexed listingId, address indexed seller, uint256 price, string metadataUri);
    event ListingCancelled(bytes32 indexed listingId);
    event ListingPurchased(
        bytes32 indexed listingId,
        address indexed buyer,
        address indexed seller,
        uint256 price,
        uint256 sellerShare,
        uint256 treasuryShare
    );
    event TreasuryUpdated(address indexed treasury);

    error NotOwner();
    error NotSeller();
    error ListingNotFound();
    error ListingNotActive();
    error InvalidPrice();
    error IncorrectPayment(uint256 sent, uint256 required);
    error ZeroAddress();
    error ReentrantCall();
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        if (_locked == 1) revert ReentrantCall();
        _locked = 1;
        _;
        _locked = 0;
    }

    constructor(address treasury_) {
        if (treasury_ == address(0)) revert ZeroAddress();
        owner = msg.sender;
        treasury = treasury_;
    }

    function setTreasury(address nextTreasury) external onlyOwner {
        if (nextTreasury == address(0)) revert ZeroAddress();
        treasury = nextTreasury;
        emit TreasuryUpdated(nextTreasury);
    }

    function createListing(
        bytes32 listingId,
        uint256 price,
        string calldata metadataUri
    ) external {
        if (price == 0) revert InvalidPrice();
        if (listings[listingId].seller != address(0)) revert ListingNotActive();
        listings[listingId] = Listing({
            seller: msg.sender,
            price: price,
            metadataUri: metadataUri,
            active: true
        });
        emit ListingCreated(listingId, msg.sender, price, metadataUri);
    }

    function cancelListing(bytes32 listingId) external {
        Listing storage listing = listings[listingId];
        if (listing.seller == address(0)) revert ListingNotFound();
        if (listing.seller != msg.sender) revert NotSeller();
        if (!listing.active) revert ListingNotActive();
        listing.active = false;
        emit ListingCancelled(listingId);
    }

    function purchase(bytes32 listingId) external payable nonReentrant {
        Listing storage listing = listings[listingId];
        if (listing.seller == address(0)) revert ListingNotFound();
        if (!listing.active) revert ListingNotActive();
        if (msg.value != listing.price) revert IncorrectPayment(msg.value, listing.price);

        listing.active = false;

        uint256 sellerShare = (msg.value * SELLER_BPS) / BPS_DENOMINATOR;
        uint256 treasuryShare = msg.value - sellerShare;

        (bool sellerOk, ) = payable(listing.seller).call{value: sellerShare}("");
        if (!sellerOk) revert TransferFailed();
        (bool treasuryOk, ) = payable(treasury).call{value: treasuryShare}("");
        if (!treasuryOk) revert TransferFailed();

        emit ListingPurchased(
            listingId,
            msg.sender,
            listing.seller,
            msg.value,
            sellerShare,
            treasuryShare
        );
    }
}
