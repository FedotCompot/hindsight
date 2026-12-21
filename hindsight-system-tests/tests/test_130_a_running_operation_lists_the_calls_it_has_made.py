"""A running operation lists the model calls it has made so far.

An operation's details show its model calls, and a call names its operation (#6547). The
control plane re-reads that list while the operation is processing, which only helps if the
calls of a run still in progress are there to read. A mental-model refresh is parked at its
second reflect turn: its first turn's calls must already be listed under the operation, in
the run (trace) that is still going, before the operation finishes.
"""

from __future__ import annotations

import asyncio

import pytest
from hindsight_client_api.api.llm_traces_api import LLMTracesApi
from hindsight_client_api.api.operations_api import OperationsApi

from hindsight_system_tests import reflect_loop
from hindsight_system_tests.payloads import consolidation, extracted, fact

pytestmark = pytest.mark.asyncio


async def test_a_running_operation_lists_the_calls_it_has_made(client, llm, bank_id, settled):
    llm.on_step("extract_facts").returns(
        extracted(fact("Alice moved to Berlin", who="Alice", entities=["Alice", "Berlin"]))
    )
    llm.on_step("consolidate").returns(consolidation())
    reflect_loop(llm, answer="Alice lives in Berlin.")
    await client.aretain(bank_id=bank_id, content="Alice moved to Berlin.")
    await settled(bank_id)
    model = await client.mental_models.create_mental_model(
        bank_id, {"name": "Housing", "source_query": "Where does Alice live?", "trigger": {"mode": "full"}}
    )
    await settled(bank_id)

    traces = LLMTracesApi(client._api_client)
    operations = OperationsApi(client._api_client)
    async with llm.hold("reflect") as first_turn:
        operation = (await client.mental_models.refresh_mental_model(bank_id, model.mental_model_id)).operation_id
        await first_turn.reached()
        second_turn = llm.hold("reflect")
        first_turn.release()
        await second_turn.reached()

        assert (await operations.get_operation_status(bank_id, operation)).status == "processing"
        # Rows are buffered and written in batches; wait for the first turn's to land.
        for _ in range(50):
            so_far = (await traces.list_llm_requests(bank_id, operation_id=operation, group=True, limit=50)).items
            if len(so_far) >= 2:
                break
            await asyncio.sleep(0.1)
        second_turn.release()

    assert sorted(r.scope for r in so_far) == ["embedding_query", "reflect_tool_call"]
    assert {r.operation for r in so_far} == {"refresh_mental_model"}
    assert {r.metadata["operation_id"] for r in so_far} == {operation}
    [running_trace] = {r.trace_id for r in so_far}

    await settled(bank_id)
    for _ in range(50):
        done = (await traces.list_llm_requests(bank_id, operation_id=operation, group=True, limit=50)).items
        if len(done) > len(so_far):
            break
        await asyncio.sleep(0.1)
    assert {r.trace_id for r in done} == {running_trace}
    assert {r.id for r in so_far} < {r.id for r in done}
