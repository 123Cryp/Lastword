// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./IRealityETH.sol";

/// @title LastwordMarket
/// @notice A small YES/NO pool that knows only Reality.eth. It never calls GenLayer or the arbitrator,
/// which shows that any existing Reality.eth consumer can use Lastword without changes.
contract LastwordMarket {
    struct Market {
        bytes32 questionId;
        uint64 closesAt;
        bool settled;
        bool refund;
        uint8 winner;
        uint256[2] pool;
    }

    // The creator is not trusted: a tiny timeout would finalize a lie at once, a huge bond would block every answer.
    uint32 public constant MIN_TIMEOUT = 1 hours;
    uint32 public constant MAX_TIMEOUT = 7 days;
    uint256 public constant MAX_MIN_BOND = 1 ether;
    uint256 public constant MAX_DURATION = 365 days;
    uint256 public constant MAX_TEXT_BYTES = 4096;

    IRealityETH public immutable reality;
    address public immutable arbitrator;
    Market[] private markets;
    mapping(uint256 => mapping(address => uint256[2])) private stakes;

    event MarketCreated(uint256 indexed id, bytes32 indexed questionId, uint64 closesAt);
    event Staked(uint256 indexed id, address indexed account, uint8 side, uint256 amount);
    event Settled(uint256 indexed id, bool refund, uint8 winner);
    event Claimed(uint256 indexed id, address indexed account, uint256 amount);

    constructor(address reality_, address arbitrator_) {
        reality = IRealityETH(reality_);
        arbitrator = arbitrator_;
    }

    function create(string calldata question, uint64 closesAt, uint32 timeout, uint256 minBond)
        external
        returns (uint256 id)
    {
        require(closesAt > block.timestamp && closesAt <= block.timestamp + MAX_DURATION, "BAD_CLOSE");
        require(timeout >= MIN_TIMEOUT && timeout <= MAX_TIMEOUT, "BAD_TIMEOUT");
        require(minBond <= MAX_MIN_BOND, "BAD_BOND");
        require(bytes(question).length <= MAX_TEXT_BYTES, "TEXT_TOO_LONG");
        id = markets.length;
        // Answers open when staking closes, so nobody can stake on a known result.
        bytes32 questionId =
            reality.askQuestionWithMinBond(0, question, arbitrator, timeout, uint32(closesAt), id, minBond);
        markets.push();
        markets[id].questionId = questionId;
        markets[id].closesAt = closesAt;
        emit MarketCreated(id, questionId, closesAt);
    }

    function stake(uint256 id, uint8 side) external payable {
        Market storage m = markets[id];
        require(block.timestamp < m.closesAt, "CLOSED");
        require(side < 2 && msg.value > 0, "BAD_STAKE");
        m.pool[side] += msg.value;
        stakes[id][msg.sender][side] += msg.value;
        emit Staked(id, msg.sender, side, msg.value);
    }

    function settle(uint256 id) external {
        Market storage m = markets[id];
        require(!m.settled, "SETTLED");
        require(reality.isFinalized(m.questionId), "NOT_FINAL");
        uint256 result = uint256(reality.resultFor(m.questionId));
        m.settled = true;
        if (result > 1 || m.pool[result] == 0) m.refund = true;
        else m.winner = uint8(result);
        emit Settled(id, m.refund, m.winner);
    }

    function claim(uint256 id) external {
        Market storage m = markets[id];
        require(m.settled, "NOT_SETTLED");
        uint256[2] memory s = stakes[id][msg.sender];
        delete stakes[id][msg.sender];
        uint256 amount = m.refund ? s[0] + s[1] : (s[m.winner] * (m.pool[0] + m.pool[1])) / m.pool[m.winner];
        require(amount > 0, "NOTHING");
        (bool ok, ) = msg.sender.call{value: amount}("");
        require(ok, "TRANSFER");
        emit Claimed(id, msg.sender, amount);
    }

    function count() external view returns (uint256) {
        return markets.length;
    }

    function getMarket(uint256 id) external view returns (Market memory) {
        return markets[id];
    }

    function stakeOf(uint256 id, address account) external view returns (uint256[2] memory) {
        return stakes[id][account];
    }
}
