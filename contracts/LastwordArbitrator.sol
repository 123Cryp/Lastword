// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./IRealityETH.sol";

/// @title LastwordArbitrator
/// @notice A Reality.eth arbitrator whose rulings come from a GenLayer Intelligent Contract.
/// The court's external messages arrive with msg.sender equal to the court's own address.
contract LastwordArbitrator {
    enum State { None, Requested, Ruled, Closed }

    struct Case {
        State state;
        bool resolved;
        uint32 round;
        uint64 requestedAt;
        address requester;
        address keeper;
        uint256 fee;
        bytes32 answer;
    }

    uint256 public constant MAX_TEXT_BYTES = 4096;
    uint256 public constant MAX_REQUESTS_PER_BOND = 3;

    IRealityETH public immutable reality;
    address public immutable deployer;
    uint256 public immutable disputeFee;
    uint256 public immutable rulingWindow;
    address public court;
    string public metadata;

    mapping(bytes32 => Case) private cases;
    mapping(bytes32 => string) private texts;
    mapping(bytes32 => uint256) private templates;
    mapping(bytes32 => uint256) public bondAtRequest;
    mapping(bytes32 => uint256) public requestsAtBond;
    mapping(address => uint256) public credits;
    uint256 public totalHeld;

    event CourtSet(address court);
    event ArbitrationRequested(bytes32 indexed questionId, uint256 round, address indexed requester, uint256 fee);
    event QuestionProvided(bytes32 indexed questionId, uint256 templateId);
    event Ruled(bytes32 indexed questionId, uint256 round, bool resolved, bytes32 answer, address keeper);
    event RulingIgnored(bytes32 indexed questionId, uint256 round);
    event Executed(bytes32 indexed questionId, uint256 round, bytes32 answer);
    event Released(bytes32 indexed questionId, uint256 round);
    event TimedOut(bytes32 indexed questionId, uint256 round);
    event Withdrawn(address indexed account, uint256 amount);

    error NotDeployer();
    error CourtAlreadySet();
    error CourtNotSet();
    error NotCourt();
    error BadConfig();
    error FeeTooLow();
    error WrongState();
    error NoNewBond();
    error TextMismatch();
    error TextTooLong();
    error TooEarly();
    error NothingToWithdraw();
    error TransferFailed();

    constructor(address reality_, uint256 disputeFee_, uint256 rulingWindow_, string memory metadata_) {
        if (reality_.code.length == 0 || rulingWindow_ < 1 hours || rulingWindow_ > 30 days) revert BadConfig();
        reality = IRealityETH(reality_);
        deployer = msg.sender;
        disputeFee = disputeFee_;
        rulingWindow = rulingWindow_;
        metadata = metadata_;
    }

    /// @notice One time only. After this nobody, the deployer included, can change who rules.
    function setCourt(address court_) external {
        if (msg.sender != deployer) revert NotDeployer();
        if (court != address(0)) revert CourtAlreadySet();
        if (court_ == address(0)) revert BadConfig();
        court = court_;
        emit CourtSet(court_);
    }

    // Reality.eth arbitrator interface

    function realitio() external view returns (address) {
        return address(reality);
    }

    function getDisputeFee(bytes32) external view returns (uint256) {
        return disputeFee;
    }

    function requestArbitration(bytes32 questionId, uint256 maxPrevious) external payable returns (bool) {
        if (court == address(0)) revert CourtNotSet();
        if (msg.value < disputeFee) revert FeeTooLow();
        Case storage c = cases[questionId];
        if (c.state == State.Requested || c.state == State.Ruled) revert WrongState();
        // Repeats at one bond are limited, or one account could freeze a question forever by requesting again.
        // More than one is allowed, or a liar could use up the only request while a source is down.
        uint256 bond = reality.getBond(questionId);
        if (bond > bondAtRequest[questionId]) {
            bondAtRequest[questionId] = bond;
            requestsAtBond[questionId] = 0;
        }
        if (requestsAtBond[questionId] >= MAX_REQUESTS_PER_BOND) revert NoNewBond();
        requestsAtBond[questionId] += 1;

        c.state = State.Requested;
        c.resolved = false;
        c.round += 1;
        c.requestedAt = uint64(block.timestamp);
        c.requester = msg.sender;
        c.keeper = address(0);
        c.fee = disputeFee;
        c.answer = bytes32(0);
        totalHeld += msg.value;
        if (msg.value > disputeFee) credits[msg.sender] += msg.value - disputeFee;

        reality.notifyOfArbitrationRequest(questionId, msg.sender, maxPrevious);
        emit ArbitrationRequested(questionId, c.round, msg.sender, disputeFee);
        return true;
    }

    /// @notice Reality.eth stores only a hash of the question. Anyone may supply the text; a wrong one cannot match.
    function provideQuestion(bytes32 questionId, uint256 templateId, uint32 openingTs, string calldata question) external {
        if (cases[questionId].state != State.Requested) revert WrongState();
        if (bytes(question).length > MAX_TEXT_BYTES) revert TextTooLong();
        bytes32 hash = keccak256(abi.encodePacked(templateId, openingTs, question));
        if (hash != reality.getContentHash(questionId)) revert TextMismatch();
        texts[questionId] = question;
        templates[questionId] = templateId;
        emit QuestionProvided(questionId, templateId);
    }

    // Ruling

    /// @dev A late or repeated ruling is ignored, not reverted, so resending is always safe.
    function rule(uint256 questionId, uint256 round, bool resolved, uint256 answer, address keeper) external {
        if (msg.sender != court) revert NotCourt();
        bytes32 id = bytes32(questionId);
        Case storage c = cases[id];
        if (c.state != State.Requested || c.round != round) {
            emit RulingIgnored(id, round);
            return;
        }
        c.state = State.Ruled;
        c.resolved = resolved;
        c.answer = bytes32(answer);
        c.keeper = keeper;
        emit Ruled(id, round, resolved, bytes32(answer), keeper);
    }

    /// @notice Writes a resolved ruling into Reality.eth, which itself checks the history inputs
    /// and pays the last answerer if they were right, otherwise the requester.
    function execute(
        bytes32 questionId,
        bytes32 lastHistoryHash,
        bytes32 lastAnswerOrCommitmentId,
        address lastAnswerer
    ) external {
        Case storage c = cases[questionId];
        if (c.state != State.Ruled || !c.resolved) revert WrongState();
        c.state = State.Closed;
        _credit(c.keeper, c.fee);
        reality.assignWinnerAndSubmitAnswerByArbitrator(
            questionId, c.answer, c.requester, lastHistoryHash, lastAnswerOrCommitmentId, lastAnswerer
        );
        emit Executed(questionId, c.round, c.answer);
    }

    /// @notice The court found no safe answer. The question reopens and bonding continues.
    function release(bytes32 questionId) external {
        Case storage c = cases[questionId];
        if (c.state != State.Ruled || c.resolved) revert WrongState();
        c.state = State.Closed;
        _credit(c.keeper, c.fee);
        reality.cancelArbitration(questionId);
        emit Released(questionId, c.round);
    }

    /// @notice No ruling arrived in time. The question reopens and the requester gets the fee back.
    function cancelTimedOut(bytes32 questionId) external {
        Case storage c = cases[questionId];
        if (c.state != State.Requested) revert WrongState();
        if (block.timestamp <= uint256(c.requestedAt) + rulingWindow) revert TooEarly();
        c.state = State.Closed;
        _credit(c.requester, c.fee);
        reality.cancelArbitration(questionId);
        emit TimedOut(questionId, c.round);
    }

    function withdraw() external {
        uint256 amount = credits[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        credits[msg.sender] = 0;
        totalHeld -= amount;
        (bool ok, ) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(msg.sender, amount);
    }

    function _credit(address account, uint256 amount) private {
        credits[account] += amount;
    }

    // Views for the court. Ids are uint256 so the GenVM ABI encoder needs no fixed-bytes type.

    function caseState(uint256 questionId) external view returns (uint256) {
        return uint256(cases[bytes32(questionId)].state);
    }

    function caseRound(uint256 questionId) external view returns (uint256) {
        return cases[bytes32(questionId)].round;
    }

    function caseTemplate(uint256 questionId) external view returns (uint256) {
        return templates[bytes32(questionId)];
    }

    function caseText(uint256 questionId) external view returns (string memory) {
        return texts[bytes32(questionId)];
    }

    function caseRequestedAt(uint256 questionId) external view returns (uint256) {
        return cases[bytes32(questionId)].requestedAt;
    }

    function getCase(bytes32 questionId) external view returns (Case memory) {
        return cases[questionId];
    }
}
