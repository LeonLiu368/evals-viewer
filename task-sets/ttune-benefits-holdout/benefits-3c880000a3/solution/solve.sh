#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 6711.73,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Jordan",
      "Victor",
      "Jose",
      "Jamal",
      "Keisha"
    ],
    "unknown_members": []
  },
  "missing_information": [
    {
      "document": "childcare_receipt",
      "member": null
    }
  ],
  "snap": {
    "eligible": true,
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Jamal",
      "Keisha"
    ],
    "unknown_members": []
  }
}
EOF
