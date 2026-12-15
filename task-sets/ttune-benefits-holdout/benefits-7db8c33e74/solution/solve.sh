#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 343.19,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Kevin",
      "Andre"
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
    "eligible": false,
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [],
    "unknown_members": []
  }
}
EOF
