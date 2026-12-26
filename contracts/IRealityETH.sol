// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @notice The part of Reality.eth v3.0 that Lastword calls. Reality.eth itself is deployed unmodified.
interface IRealityETH {
    function askQuestionWithMinBond(
        uint256 template_id,
        string calldata question,
        address arbitrator,
        uint32 timeout,
        uint32 opening_ts,
        uint256 nonce,
        uint256 min_bond
    ) external payable returns (bytes32);

    function notifyOfArbitrationRequest(bytes32 question_id, address requester, uint256 max_previous) external;

    function cancelArbitration(bytes32 question_id) external;

    function assignWinnerAndSubmitAnswerByArbitrator(
        bytes32 question_id,
        bytes32 answer,
        address payee_if_wrong,
        bytes32 last_history_hash,
        bytes32 last_answer_or_commitment_id,
        address last_answerer
    ) external;

    function getContentHash(bytes32 question_id) external view returns (bytes32);

    function getBond(bytes32 question_id) external view returns (uint256);

    function isFinalized(bytes32 question_id) external view returns (bool);

    function resultFor(bytes32 question_id) external view returns (bytes32);
}
